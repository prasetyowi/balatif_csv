"""
Balatif CSV Lab Folder Watcher Agent
Monitors instrument PDF export directories directly from the SQL Server
master mesin table (/YYYY/MM/ automatically, with watchdog + polling fallback,
automatic month rollover, and automatic reload when master mesin changes),
auto-detects PDF template (HPLC / JASCO P-2000 / etc.), parses metadata +
SHA-256 checksum, posts multipart/form-data to POST /api/lab/ingest with
X-Agent-Api-Key, and manages processed/failed/retry queues.
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import shutil
import time
from dataclasses import dataclass
from datetime import datetime
from logging.handlers import RotatingFileHandler
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import requests
from watchdog.events import FileSystemEventHandler
from watchdog.observers import Observer

try:
    import pyodbc
except ImportError:
    pyodbc = None  # type: ignore[assignment]

try:
    from dotenv import load_dotenv
except ImportError:
    load_dotenv = None

from pdf_parser import compute_sha256, extract_machine_from_filename, parse_lab_pdf

DEFAULT_LOG_PATH = Path(os.getenv("WATCHER_LOG_FILE", str(Path(__file__).resolve().parent / "logs" / "watcher_agent.log")))


def _setup_logger() -> logging.Logger:
    logger = logging.getLogger("balatif_watcher")
    if logger.handlers:
        return logger
    logger.setLevel(logging.INFO)
    fmt = logging.Formatter("%(asctime)s [%(levelname)s] %(message)s", "%Y-%m-%d %H:%M:%S")
    try:
        DEFAULT_LOG_PATH.parent.mkdir(parents=True, exist_ok=True)
        fh = RotatingFileHandler(str(DEFAULT_LOG_PATH), maxBytes=5 * 1024 * 1024, backupCount=5, encoding="utf-8")
        fh.setFormatter(fmt)
        logger.addHandler(fh)
    except OSError:
        pass
    sh = logging.StreamHandler()
    sh.setFormatter(logging.Formatter("%(message)s"))
    logger.addHandler(sh)
    return logger


logger = _setup_logger()

DEFAULT_WATCH_TARGETS_JSON = "[]"


def current_year_month() -> Tuple[str, str]:
    now = datetime.now()
    return now.strftime("%Y"), now.strftime("%m")


def parse_year_month_arg(value: str) -> Tuple[str, str]:
    cleaned = value.strip().replace("-", "/")
    parts = cleaned.split("/")
    if len(parts) != 2 or not (parts[0].isdigit() and parts[1].isdigit()):
        raise ValueError(f"Format --ym tidak valid: '{value}'. Gunakan YYYY/MM, mis. 2026/12")
    year = parts[0].zfill(4)
    month = parts[1].zfill(2)
    if not (1 <= int(month) <= 12):
        raise ValueError(f"Bulan tidak valid pada --ym: '{value}'")
    return year, month


def ensure_watch_dirs(active_dir: Path) -> Tuple[Path, Path]:
    """Memastikan folder aktif (/YYYY/MM/), processed, dan failed selalu tersedia."""
    active_dir.mkdir(parents=True, exist_ok=True)
    processed_dir = active_dir / "processed"
    failed_dir = active_dir / "failed"
    processed_dir.mkdir(parents=True, exist_ok=True)
    failed_dir.mkdir(parents=True, exist_ok=True)
    return processed_dir, failed_dir


@dataclass
class WatchTarget:
    machine_code: str
    instrument_type: str
    watch_dir: Path
    use_monthly_subdir: bool = True

    def active_dir(self, ym: Optional[Tuple[str, str]] = None) -> Path:
        if not self.use_monthly_subdir:
            return self.watch_dir
        year, month = ym if ym is not None else current_year_month()
        return self.watch_dir / year / month


def get_sql_connection():
    if pyodbc is None:
        raise RuntimeError(
            "Modul 'pyodbc' belum terpasang. Jalankan 'pip install pyodbc' "
            "atau gunakan --no-db untuk memakai WATCH_TARGETS_JSON."
        )

    conn_str = os.getenv("MSSQL_CONN_STR")
    if conn_str:
        return pyodbc.connect(conn_str, timeout=10)

    driver = os.getenv("DB_DRIVER", "ODBC Driver 17 for SQL Server")
    server = os.getenv("DB_SERVER", "localhost")
    database = os.getenv("DB_NAME", "balatif_csv")
    user = os.getenv("DB_USER", "")
    password = os.getenv("DB_PASSWORD", "")

    if user:
        built = (
            f"DRIVER={{{driver}}};"
            f"SERVER={server};"
            f"DATABASE={database};"
            f"UID={user};"
            f"PWD={password};"
            "TrustServerCertificate=yes;"
        )
    else:
        built = (
            f"DRIVER={{{driver}}};"
            f"SERVER={server};"
            f"DATABASE={database};"
            "Trusted_Connection=yes;"
            "TrustServerCertificate=yes;"
        )
    return pyodbc.connect(built, timeout=10)


def load_targets_from_db(
    table_name: str,
    code_col: str,
    dir_col: str,
    type_col: Optional[str],
    active_col: Optional[str],
    use_monthly_subdir: bool,
) -> List[WatchTarget]:
    """Membaca daftar WatchTarget langsung dari tabel master mesin di SQL Server."""
    select_cols = [f"[{code_col}]", f"[{dir_col}]"]
    if type_col:
        select_cols.append(f"[{type_col}]")

    where_clauses = [f"[{dir_col}] IS NOT NULL", f"LTRIM(RTRIM([{dir_col}])) <> ''"]
    if active_col:
        where_clauses.append(f"[{active_col}] = 1")

    query = (
        f"SELECT {', '.join(select_cols)} "
        f"FROM [{table_name}] "
        f"WHERE {' AND '.join(where_clauses)} "
        f"ORDER BY [{code_col}]"
    )

    targets: List[WatchTarget] = []
    with get_sql_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(query)
        for row in cursor.fetchall():
            machine_code = str(row[0]).strip().upper()
            raw_dir = str(row[1]).strip()
            instrument_type = (
                str(row[2]).strip().upper()
                if type_col and len(row) > 2 and row[2] is not None and str(row[2]).strip()
                else "AUTO"
            )
            targets.append(
                WatchTarget(
                    machine_code=machine_code,
                    instrument_type=instrument_type,
                    watch_dir=Path(raw_dir),
                    use_monthly_subdir=use_monthly_subdir,
                )
            )
    return targets


def targets_signature(targets: List[WatchTarget]) -> List[Tuple[str, str, str, bool]]:
    return [
        (t.machine_code, t.instrument_type, str(t.watch_dir), t.use_monthly_subdir)
        for t in targets
    ]


class RetryQueue:
    def __init__(self, queue_file: Path) -> None:
        self.queue_file = queue_file
        self.items: List[Dict[str, Any]] = []
        self._load()

    def _load(self) -> None:
        if self.queue_file.exists():
            try:
                loaded = json.loads(self.queue_file.read_text(encoding="utf-8"))
                self.items = loaded if isinstance(loaded, list) else []
            except Exception:
                self.items = []

    def _save(self) -> None:
        self.queue_file.parent.mkdir(parents=True, exist_ok=True)
        self.queue_file.write_text(json.dumps(self.items, indent=2), encoding="utf-8")

    def enqueue(
        self,
        file_path: str,
        machine_code: str,
        instrument_type: str,
        target_machine_code: Optional[str] = None,
        last_error: str = "",
    ) -> None:
        now_ts = time.time()
        existing = next((i for i in self.items if i.get("file_path") == file_path), None)
        if existing is not None:
            retry_count = int(existing.get("retry_count", 0)) + 1
            delay = min(300, 5 * (2 ** min(retry_count, 6)))
            existing["retry_count"] = retry_count
            existing["next_retry_at"] = now_ts + delay
            existing["last_error"] = last_error[:500]
        else:
            self.items.append(
                {
                    "file_path": file_path,
                    "machine_code": machine_code,
                    "instrument_type": instrument_type,
                    "target_machine_code": target_machine_code or machine_code,
                    "retry_count": 1,
                    "next_retry_at": now_ts + 5,
                    "last_error": last_error[:500],
                }
            )
        self._save()

    def is_due(self, item: Dict[str, Any]) -> bool:
        return time.time() >= float(item.get("next_retry_at", 0))

    def remove(self, file_path: str) -> None:
        self.items = [i for i in self.items if i.get("file_path") != file_path]
        self._save()


def move_file_safe(src: Path, dest_dir: Path) -> Path:
    dest_dir.mkdir(parents=True, exist_ok=True)
    target = dest_dir / src.name
    if target.exists():
        target = dest_dir / f"{int(time.time())}_{src.name}"
    shutil.move(str(src), str(target))
    return target


def report_ingest_error(
    api_url: str,
    api_key: str,
    *,
    pdf_original_filename: str,
    error_stage: str,
    error_message: str,
    machine_code: Optional[str] = None,
    instrument_type: Optional[str] = None,
    sha256_checksum: Optional[str] = None,
    http_status: Optional[int] = None,
    failed_file_path: Optional[str] = None,
) -> None:
    try:
        requests.post(
            f"{api_url.rstrip('/')}/api/lab/ingest-errors",
            headers={"X-Agent-Api-Key": api_key, "Content-Type": "application/json"},
            json={
                "source_agent": "python-watcher-agent",
                "machine_code": machine_code,
                "instrument_type": instrument_type,
                "pdf_original_filename": pdf_original_filename,
                "sha256_checksum": sha256_checksum,
                "error_stage": error_stage,
                "http_status": http_status,
                "error_message": error_message[:1500],
                "failed_file_path": failed_file_path,
            },
            timeout=10,
        )
    except requests.RequestException as exc:
        logger.warning(f"[LOG SYNC WARN] Gagal kirim log error ke API: {exc}")


def ingest_pdf_file(
    pdf_path: Path,
    target: WatchTarget,
    api_url: str,
    api_key: str,
    retry_queue: RetryQueue,
    stable_wait: float = 0.5,
) -> bool:
    if not pdf_path.exists() or pdf_path.suffix.lower() != ".pdf":
        return False
    if pdf_path.parent.name in ("processed", "failed"):
        return False

    processed_dir, failed_dir = ensure_watch_dirs(pdf_path.parent)

    # Wait briefly to ensure instrument finished flushing the PDF
    if stable_wait > 0:
        time.sleep(stable_wait)

    filename_machine = extract_machine_from_filename(pdf_path).strip().upper()
    resolved_machine_code = filename_machine if filename_machine else target.machine_code.upper()

    try:
        meta = parse_lab_pdf(pdf_path, target.instrument_type)
    except Exception as exc:
        sha = None
        try:
            sha = compute_sha256(pdf_path)
        except Exception:
            pass
        moved = move_file_safe(pdf_path, failed_dir)
        retry_queue.remove(str(pdf_path))
        err_msg = f"[PARSER ERROR] {pdf_path.name}: {exc}"
        logger.error(err_msg)
        report_ingest_error(
            api_url,
            api_key,
            pdf_original_filename=pdf_path.name,
            error_stage="PARSER_ERROR",
            error_message=str(exc),
            machine_code=resolved_machine_code,
            instrument_type=target.instrument_type,
            sha256_checksum=sha,
            failed_file_path=str(moved),
        )
        return False

    template_code = str(meta.get("template_code") or "UNKNOWN")
    detected_type = str(meta.get("detected_instrument_type") or target.instrument_type or "").strip().upper()
    detected_code = str(meta.get("detected_instrument_code") or resolved_machine_code or "").strip().upper()

    if filename_machine and filename_machine != target.machine_code.upper():
        logger.info(
            f"[FILENAME MATCH] {pdf_path.name}: memakai machine_code '{resolved_machine_code}' "
            f"dan template '{template_code}' dari nama file"
        )

    raw_meta_payload = {
        "schema_version": meta.get("schema_version", "1.0"),
        "template_code": template_code,
        "instrument_type": detected_type or None,
        "warnings": meta.get("warnings", []),
        "raw_extracted_json": meta.get("raw_extracted_json", {}),
        "raw_text_excerpt": meta.get("raw_text_excerpt", ""),
    }

    form_data: Dict[str, str] = {
        "template_code": template_code,
        "sha256_checksum": meta["sha256_checksum"],
        "pdf_original_filename": meta.get("pdf_filename") or meta.get("pdf_original_filename") or pdf_path.name,
        "raw_metadata_json": json.dumps(raw_meta_payload, ensure_ascii=False),
        "raw_extracted_json": json.dumps(meta.get("raw_extracted_json", {}), ensure_ascii=False),
        "parameters": json.dumps(meta.get("parameters", []), ensure_ascii=False),
        "warnings": json.dumps(meta.get("warnings", []), ensure_ascii=False),
    }
    if meta.get("sample_name"):
        form_data["sample_name"] = str(meta["sample_name"])
    if resolved_machine_code:
        form_data["machine_code"] = resolved_machine_code
    if detected_type:
        form_data["instrument_type"] = detected_type
    if meta.get("analyst_name"):
        form_data["analyst_name"] = str(meta["analyst_name"])
    if meta.get("instrument_serial_no"):
        form_data["instrument_serial_no"] = str(meta["instrument_serial_no"])
    if meta.get("instrument_model"):
        form_data["instrument_model"] = str(meta["instrument_model"])
    if meta.get("method_name"):
        form_data["method_name"] = str(meta["method_name"])
    if meta.get("evaluation_status"):
        form_data["evaluation_status"] = str(meta["evaluation_status"])
    if detected_code:
        form_data["detected_instrument_code"] = detected_code
    if meta.get("result_id"):
        form_data["result_id"] = str(meta["result_id"])
    if meta.get("analyzed_at"):
        form_data["analyzed_at"] = str(meta["analyzed_at"])
    if meta.get("vial_no"):
        form_data["vial_no"] = str(meta["vial_no"])
    if meta.get("injection_no"):
        form_data["injection_no"] = str(meta["injection_no"])
    if meta.get("injection_volume") is not None:
        form_data["injection_volume"] = str(meta["injection_volume"])
    if meta.get("run_time_min") is not None:
        form_data["run_time_min"] = str(meta["run_time_min"])

    endpoint = f"{api_url.rstrip('/')}/api/lab/ingest"
    try:
        with pdf_path.open("rb") as f:
            resp = requests.post(
                endpoint,
                headers={"X-Agent-Api-Key": api_key},
                data=form_data,
                files={"file": (pdf_path.name, f, "application/pdf")},
                timeout=30,
            )
        if resp.status_code in (200, 201):
            res_json = resp.json()
            logger.info(
                f"[INGEST OK] {pdf_path.name} -> {resolved_machine_code} ({detected_type}) | "
                f"Sample={res_json.get('sample_name')} | Status={res_json.get('match_status')} | "
                f"SHA256={meta['sha256_checksum'][:12]}..."
            )
            if res_json.get("match_status") == "UNMATCHED":
                detail = res_json.get("match_detail") or (
                    f"sample_name='{res_json.get('sample_name')}' tidak ditemukan persis di qc_samples "
                    f"(Mesin='{resolved_machine_code}' cocok)."
                )
                logger.warning(
                    f"[UNMATCHED DETAIL] File='{pdf_path.name}' | "
                    f"Mesin(File)='{resolved_machine_code}' | Instrument(File)='{detected_type}' | "
                    f"Sample(PDF)='{meta.get('sample_name')}' | Analis(PDF)='{meta.get('analyst_name')}' | "
                    f"Detail={detail}"
                )
            retry_queue.remove(str(pdf_path))
            move_file_safe(pdf_path, processed_dir)
            return True

        if resp.status_code >= 500:
            logger.warning(f"[RETRY QUEUED] Server {resp.status_code}: {resp.text}")
            retry_queue.enqueue(
                str(pdf_path),
                resolved_machine_code,
                detected_type,
                target_machine_code=target.machine_code,
                last_error=f"HTTP {resp.status_code}: {resp.text}",
            )
            return False

        logger.error(
            f"[INGEST REJECTED] File='{pdf_path.name}' (HTTP {resp.status_code}) | "
            f"Mesin(File)='{resolved_machine_code}' | Instrument(File)='{detected_type}' | "
            f"Sample(PDF)='{meta.get('sample_name')}' | Analis(PDF)='{meta.get('analyst_name')}' | "
            f"Detail={resp.text}"
        )
        retry_queue.remove(str(pdf_path))
        move_file_safe(pdf_path, failed_dir)
        return False

    except requests.RequestException as exc:
        logger.warning(f"[NETWORK RETRY QUEUED] {pdf_path.name}: {exc}")
        retry_queue.enqueue(
            str(pdf_path),
            resolved_machine_code,
            detected_type,
            target_machine_code=target.machine_code,
            last_error=str(exc),
        )
        return False


class PdfEventHandler(FileSystemEventHandler):
    def __init__(
        self,
        target: WatchTarget,
        api_url: str,
        api_key: str,
        retry_queue: RetryQueue,
        stable_wait: float,
    ) -> None:
        self.target = target
        self.api_url = api_url
        self.api_key = api_key
        self.retry_queue = retry_queue
        self.stable_wait = stable_wait

    def on_created(self, event) -> None:  # type: ignore[override]
        if not event.is_directory and str(event.src_path).lower().endswith(".pdf"):
            ingest_pdf_file(
                Path(event.src_path),
                self.target,
                self.api_url,
                self.api_key,
                self.retry_queue,
                self.stable_wait,
            )


def scan_once(
    targets: List[WatchTarget],
    api_url: str,
    api_key: str,
    retry_queue: RetryQueue,
    stable_wait: float,
    ym: Optional[Tuple[str, str]] = None,
) -> int:
    processed_count = 0
    # 1. Drain retry queue first
    for item in list(retry_queue.items):
        p = Path(item["file_path"])
        target_code = item.get("target_machine_code", item["machine_code"])
        t = next((x for x in targets if x.machine_code == target_code), None)
        if t and p.exists():
            if retry_queue.is_due(item) and ingest_pdf_file(p, t, api_url, api_key, retry_queue, stable_wait):
                processed_count += 1
        elif not p.exists():
            retry_queue.remove(item["file_path"])

    # 2. Poll PDFs in each active (/YYYY/MM/) watch directory
    for target in targets:
        try:
            active_dir = target.active_dir(ym)
            ensure_watch_dirs(active_dir)
            for pdf_file in sorted(active_dir.glob("*.pdf")):
                if ingest_pdf_file(pdf_file, target, api_url, api_key, retry_queue, stable_wait):
                    processed_count += 1
        except OSError as exc:
            print(f"[DIR ERROR] {target.machine_code} ({target.watch_dir}): {exc}")
    return processed_count


def start_observers(
    targets: List[WatchTarget],
    api_url: str,
    api_key: str,
    retry_queue: RetryQueue,
    stable_wait: float,
    ym: Optional[Tuple[str, str]] = None,
) -> List[Observer]:
    observers: List[Observer] = []
    for target in targets:
        try:
            active_dir = target.active_dir(ym)
            ensure_watch_dirs(active_dir)
            obs = Observer()
            obs.schedule(
                PdfEventHandler(target, api_url, api_key, retry_queue, stable_wait),
                str(active_dir),
                recursive=False,
            )
            obs.start()
            observers.append(obs)
            print(f"[WATCHER STARTED] {target.machine_code} ({target.instrument_type}) -> {active_dir}")
        except OSError as exc:
            print(f"[OBSERVER ERROR] Gagal memantau {target.machine_code} ({target.watch_dir}): {exc}")
    return observers


def stop_observers(observers: List[Observer]) -> None:
    for obs in observers:
        obs.stop()
    for obs in observers:
        obs.join()


def load_fallback_targets(use_monthly: bool) -> List[WatchTarget]:
    raw_json = os.getenv("WATCH_TARGETS_JSON", DEFAULT_WATCH_TARGETS_JSON)
    targets: List[WatchTarget] = []
    for entry in json.loads(raw_json):
        targets.append(
            WatchTarget(
                machine_code=entry["machine_code"].upper(),
                instrument_type=entry.get("instrument_type", "AUTO").upper(),
                watch_dir=Path(entry["watch_dir"]),
                use_monthly_subdir=bool(entry.get("use_monthly_subdir", use_monthly)),
            )
        )
    return targets


def main() -> None:
    if load_dotenv is not None:
        env_file = Path(__file__).resolve().parent / ".env"
        if env_file.exists():
            load_dotenv(dotenv_path=env_file)
        else:
            load_dotenv()

    parser = argparse.ArgumentParser(description="Balatif CSV Lab PDF Watcher Agent (Master Mesin DB)")
    parser.add_argument("--api-url", default=os.getenv("BALATIF_API_URL", "http://localhost:4000"))
    parser.add_argument("--api-key", default=os.getenv("AGENT_API_KEY", "balatif-agent-secret-key-2026"))
    parser.add_argument("--machine-code", help="Single machine code override (e.g. HPLC-03 or JASCO P-2000)")
    parser.add_argument("--instrument-type", default="AUTO", help="Instrument type hint (AUTO/HPLC/JASCO P-2000/SPEKTRO/TITRASI/FTIR)")
    parser.add_argument("--watch-dir", help="Single base watch folder path override")
    parser.add_argument("--poll-interval", type=float, default=float(os.getenv("POLL_INTERVAL_SEC", "5")))
    parser.add_argument("--ym", help="Manual override folder bulan dalam format YYYY/MM (mis. 2026/12)")
    parser.add_argument(
        "--no-monthly-subdir",
        action="store_true",
        help="Nonaktifkan subdirektori otomatis /YYYY/MM/ dan pantau langsung base watch_dir",
    )
    parser.add_argument("--once", action="store_true", help="Scan once and exit")

    # Pengaturan pembacaan direktori dari tabel master mesin (SQL Server)
    parser.add_argument(
        "--no-db",
        action="store_true",
        help="Nonaktifkan pembacaan dari SQL Server dan gunakan WATCH_TARGETS_JSON",
    )
    parser.add_argument(
        "--table",
        default=os.getenv("MACHINE_TABLE_NAME", "mst_machines"),
        help="Nama tabel master mesin (default: mst_machines)",
    )
    parser.add_argument(
        "--code-col",
        default=os.getenv("MACHINE_CODE_COL", "machine_code"),
        help="Nama kolom kode mesin",
    )
    parser.add_argument(
        "--dir-col",
        default=os.getenv("MACHINE_DIR_COL", "watch_folder_path"),
        help="Nama kolom path direktori pada tabel master mesin",
    )
    parser.add_argument(
        "--type-col",
        default=os.getenv("MACHINE_TYPE_COL", ""),
        help="Nama kolom tipe instrumen (opsional; kosongkan untuk AUTO detect)",
    )
    parser.add_argument(
        "--active-col",
        default=os.getenv("MACHINE_ACTIVE_COL", "is_active"),
        help="Nama kolom status aktif (isi '' jika tabel tidak punya kolom is_active)",
    )
    parser.add_argument(
        "--db-sync-interval",
        type=float,
        default=float(os.getenv("DB_SYNC_INTERVAL_SEC", "15")),
        help="Interval pengecekan ulang tabel master mesin dalam detik (default: 15)",
    )
    args = parser.parse_args()

    use_monthly = not args.no_monthly_subdir
    fixed_ym = parse_year_month_arg(args.ym) if args.ym else None
    type_col = args.type_col.strip() or None
    active_col = args.active_col.strip() or None
    use_db = not args.no_db and not (args.machine_code and args.watch_dir)

    targets: List[WatchTarget] = []
    if args.machine_code and args.watch_dir:
        targets.append(
            WatchTarget(
                machine_code=args.machine_code.upper(),
                instrument_type=args.instrument_type.upper(),
                watch_dir=Path(args.watch_dir),
                use_monthly_subdir=use_monthly,
            )
        )
    elif use_db:
        try:
            targets = load_targets_from_db(
                table_name=args.table,
                code_col=args.code_col,
                dir_col=args.dir_col,
                type_col=type_col,
                active_col=active_col,
                use_monthly_subdir=use_monthly,
            )
            print(f"[DB LOADED] Memuat {len(targets)} target direktori dari tabel '{args.table}'.")
        except Exception as exc:
            print(f"[DB FALLBACK] Gagal membaca tabel '{args.table}' ({exc}); memakai WATCH_TARGETS_JSON.")
            targets = load_fallback_targets(use_monthly)
    else:
        targets = load_fallback_targets(use_monthly)

    retry_queue = RetryQueue(Path(os.getenv("RETRY_QUEUE_FILE", "./retry_queue.json")))
    stable_wait = 0.1 if args.once else float(os.getenv("FILE_STABLE_WAIT_SEC", "1.0"))
    active_ym = fixed_ym if fixed_ym is not None else current_year_month()

    if args.once:
        count = scan_once(targets, args.api_url, args.api_key, retry_queue, stable_wait, ym=active_ym)
        print(f"[WATCHER --once] Completed scan ({active_ym[0]}/{active_ym[1]}). Processed={count}")
        return

    observers = start_observers(
        targets, args.api_url, args.api_key, retry_queue, stable_wait, ym=active_ym
    )
    last_db_check = time.monotonic()

    try:
        while True:
            need_reload_observers = False

            # 1. Cek pergantian bulan otomatis
            if fixed_ym is None and use_monthly:
                latest_ym = current_year_month()
                if latest_ym != active_ym:
                    scan_once(targets, args.api_url, args.api_key, retry_queue, stable_wait, ym=active_ym)
                    active_ym = latest_ym
                    need_reload_observers = True
                    print(f"[MONTH ROLLOVER] Switched watch directory to /{active_ym[0]}/{active_ym[1]}/")

            # 2. Cek perubahan direktori pada tabel master mesin secara berkala
            if use_db and (time.monotonic() - last_db_check) >= args.db_sync_interval:
                last_db_check = time.monotonic()
                try:
                    new_targets = load_targets_from_db(
                        table_name=args.table,
                        code_col=args.code_col,
                        dir_col=args.dir_col,
                        type_col=type_col,
                        active_col=active_col,
                        use_monthly_subdir=use_monthly,
                    )
                    if targets_signature(new_targets) != targets_signature(targets):
                        print(
                            f"[MASTER RELOAD] Perubahan direktori di tabel '{args.table}' terdeteksi "
                            f"({len(targets)} -> {len(new_targets)} mesin). Memuat ulang observer..."
                        )
                        targets = new_targets
                        need_reload_observers = True
                except Exception as exc:
                    print(f"[DB WARNING] Gagal cek update tabel '{args.table}', tetap memakai target aktif: {exc}")

            if need_reload_observers:
                stop_observers(observers)
                observers = start_observers(
                    targets, args.api_url, args.api_key, retry_queue, stable_wait, ym=active_ym
                )

            scan_once(targets, args.api_url, args.api_key, retry_queue, stable_wait, ym=active_ym)
            time.sleep(args.poll_interval)
    except KeyboardInterrupt:
        stop_observers(observers)


if __name__ == "__main__":
    main()