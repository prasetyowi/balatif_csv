"""
Balatif CSV Lab Folder Watcher Agent
Monitors instrument PDF export directories (/YYYY/MM/ automatically, with
watchdog + polling fallback and automatic month rollover), auto-detects PDF
template (HPLC / JASCO P-2000 / etc.), parses metadata + SHA-256 checksum,
posts multipart/form-data to POST /api/lab/ingest with X-Agent-Api-Key,
and manages processed/failed/retry queues.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import time
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import requests
from watchdog.events import FileSystemEventHandler
from watchdog.observers import Observer

try:
    from dotenv import load_dotenv
except ImportError:
    load_dotenv = None

from pdf_parser import extract_machine_from_filename, parse_lab_pdf

DEFAULT_WATCH_TARGETS_JSON = json.dumps(
    [
        {
            "machine_code": "HPLC-03",
            "instrument_type": "HPLC",
            "watch_dir": "./watch_folders/HPLC",
        },
        {
            "machine_code": "JASCO P-2000",
            "instrument_type": "JASCO P-2000",
            "watch_dir": "./watch_folders/JASCO P-2000",
        },
    ]
)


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


class RetryQueue:
    def __init__(self, queue_file: Path) -> None:
        self.queue_file = queue_file
        self.items: List[Dict[str, str]] = []
        self._load()

    def _load(self) -> None:
        if self.queue_file.exists():
            try:
                self.items = json.loads(self.queue_file.read_text(encoding="utf-8"))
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
    ) -> None:
        if not any(i["file_path"] == file_path for i in self.items):
            self.items.append(
                {
                    "file_path": file_path,
                    "machine_code": machine_code,
                    "instrument_type": instrument_type,
                    "target_machine_code": target_machine_code or machine_code,
                }
            )
            self._save()

    def remove(self, file_path: str) -> None:
        self.items = [i for i in self.items if i["file_path"] != file_path]
        self._save()


def move_file_safe(src: Path, dest_dir: Path) -> Path:
    dest_dir.mkdir(parents=True, exist_ok=True)
    target = dest_dir / src.name
    if target.exists():
        target = dest_dir / f"{int(time.time())}_{src.name}"
    shutil.move(str(src), str(target))
    return target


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

    try:
        meta = parse_lab_pdf(pdf_path, target.instrument_type)
    except Exception as exc:
        print(f"[PARSER ERROR] {pdf_path.name}: {exc}")
        move_file_safe(pdf_path, failed_dir)
        return False

    filename_machine = extract_machine_from_filename(pdf_path).strip().upper()
    resolved_machine_code = filename_machine if filename_machine else target.machine_code.upper()
    detected_type = str(meta.get("detected_instrument_type") or target.instrument_type).strip().upper()
    detected_code = str(meta.get("detected_instrument_code") or resolved_machine_code).strip().upper()

    if filename_machine and filename_machine != target.machine_code.upper():
        print(
            f"[FILENAME MATCH] {pdf_path.name}: memakai machine_code '{resolved_machine_code}' "
            f"dan instrument '{detected_type}' dari nama file"
        )

    raw_meta_payload = {
        "instrument_type": detected_type,
        "extra_metadata": meta.get("extra_metadata", {}),
        "raw_text_excerpt": meta["raw_text_excerpt"],
    }

    form_data = {
        "sample_name": meta["sample_name"],
        "machine_code": resolved_machine_code,
        "instrument_type": detected_type,
        "analyst_name": meta["analyst_name"],
        "sha256_checksum": meta["sha256_checksum"],
        "pdf_original_filename": meta["pdf_original_filename"],
        "raw_metadata_json": json.dumps(raw_meta_payload),
    }
    if detected_code:
        form_data["detected_instrument_code"] = detected_code
    if meta.get("result_id"):
        form_data["result_id"] = meta["result_id"]
    if meta.get("analyzed_at"):
        form_data["analyzed_at"] = meta["analyzed_at"]
    if meta.get("vial_no"):
        form_data["vial_no"] = meta["vial_no"]
    if meta.get("injection_no"):
        form_data["injection_no"] = meta["injection_no"]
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
            print(
                f"[INGEST OK] {pdf_path.name} -> {resolved_machine_code} ({detected_type}) | "
                f"Sample={res_json.get('sample_name')} | Status={res_json.get('match_status')} | "
                f"SHA256={meta['sha256_checksum'][:12]}..."
            )
            if res_json.get("match_status") == "UNMATCHED":
                detail = res_json.get("match_detail") or (
                    f"sample_name='{res_json.get('sample_name')}' tidak ditemukan persis di qc_samples "
                    f"(Mesin='{resolved_machine_code}' cocok)."
                )
                print(
                    f"[UNMATCHED DETAIL] File='{pdf_path.name}' | "
                    f"Mesin(File)='{resolved_machine_code}' | Instrument(File)='{detected_type}' | "
                    f"Sample(PDF)='{meta.get('sample_name')}' | Analis(PDF)='{meta.get('analyst_name')}' | "
                    f"Detail={detail}"
                )
            retry_queue.remove(str(pdf_path))
            move_file_safe(pdf_path, processed_dir)
            return True

        if resp.status_code >= 500:
            print(f"[RETRY QUEUED] Server {resp.status_code}: {resp.text}")
            retry_queue.enqueue(
                str(pdf_path),
                resolved_machine_code,
                detected_type,
                target_machine_code=target.machine_code,
            )
            return False

        print(
            f"[INGEST REJECTED] File='{pdf_path.name}' (HTTP {resp.status_code}) | "
            f"Mesin(File)='{resolved_machine_code}' | Instrument(File)='{detected_type}' | "
            f"Sample(PDF)='{meta.get('sample_name')}' | Analis(PDF)='{meta.get('analyst_name')}' | "
            f"Detail={resp.text}"
        )
        retry_queue.remove(str(pdf_path))
        move_file_safe(pdf_path, failed_dir)
        return False

    except requests.RequestException as exc:
        print(f"[NETWORK RETRY QUEUED] {pdf_path.name}: {exc}")
        retry_queue.enqueue(
            str(pdf_path),
            resolved_machine_code,
            detected_type,
            target_machine_code=target.machine_code,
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
            if ingest_pdf_file(p, t, api_url, api_key, retry_queue, stable_wait):
                processed_count += 1
        elif not p.exists():
            retry_queue.remove(item["file_path"])

    # 2. Poll PDFs in each active (/YYYY/MM/) watch directory
    for target in targets:
        active_dir = target.active_dir(ym)
        ensure_watch_dirs(active_dir)
        for pdf_file in sorted(active_dir.glob("*.pdf")):
            if ingest_pdf_file(pdf_file, target, api_url, api_key, retry_queue, stable_wait):
                processed_count += 1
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
    return observers


def stop_observers(observers: List[Observer]) -> None:
    for obs in observers:
        obs.stop()
    for obs in observers:
        obs.join()


def main() -> None:
    if load_dotenv is not None:
        env_file = Path(__file__).resolve().parent / ".env"
        if env_file.exists():
            load_dotenv(dotenv_path=env_file)
        else:
            load_dotenv()

    parser = argparse.ArgumentParser(description="Balatif CSV Lab PDF Watcher Agent")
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
    args = parser.parse_args()

    use_monthly = not args.no_monthly_subdir
    fixed_ym = parse_year_month_arg(args.ym) if args.ym else None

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
    else:
        raw_json = os.getenv("WATCH_TARGETS_JSON", DEFAULT_WATCH_TARGETS_JSON)
        for entry in json.loads(raw_json):
            targets.append(
                WatchTarget(
                    machine_code=entry["machine_code"].upper(),
                    instrument_type=entry.get("instrument_type", "AUTO").upper(),
                    watch_dir=Path(entry["watch_dir"]),
                    use_monthly_subdir=bool(entry.get("use_monthly_subdir", use_monthly)),
                )
            )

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

    try:
        while True:
            if fixed_ym is None and use_monthly:
                latest_ym = current_year_month()
                if latest_ym != active_ym:
                    # Sapu sisa file terakhir di bulan lama sebelum berpindah
                    scan_once(targets, args.api_url, args.api_key, retry_queue, stable_wait, ym=active_ym)
                    stop_observers(observers)
                    active_ym = latest_ym
                    observers = start_observers(
                        targets, args.api_url, args.api_key, retry_queue, stable_wait, ym=active_ym
                    )
                    print(f"[MONTH ROLLOVER] Switched watch directory to /{active_ym[0]}/{active_ym[1]}/")

            scan_once(targets, args.api_url, args.api_key, retry_queue, stable_wait, ym=active_ym)
            time.sleep(args.poll_interval)
    except KeyboardInterrupt:
        stop_observers(observers)


if __name__ == "__main__":
    main()