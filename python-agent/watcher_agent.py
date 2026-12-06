"""
Balatif CSV Lab Folder Watcher Agent
Monitors instrument PDF export directories (watchdog + polling fallback),
parses PDF metadata + SHA-256 checksum, posts multipart/form-data to
POST /api/lab/ingest with X-Agent-Api-Key, and manages processed/failed/retry queues.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Dict, List

import requests
from watchdog.events import FileSystemEventHandler
from watchdog.observers import Observer

from pdf_parser import parse_lab_pdf


@dataclass
class WatchTarget:
    machine_code: str
    instrument_type: str
    watch_dir: Path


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

    def enqueue(self, file_path: str, machine_code: str, instrument_type: str) -> None:
        if not any(i["file_path"] == file_path for i in self.items):
            self.items.append(
                {
                    "file_path": file_path,
                    "machine_code": machine_code,
                    "instrument_type": instrument_type,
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

    # Wait briefly to ensure instrument finished flushing the PDF
    if stable_wait > 0:
        time.sleep(stable_wait)

    try:
        meta = parse_lab_pdf(pdf_path, target.instrument_type)
    except Exception as exc:
        print(f"[PARSER ERROR] {pdf_path.name}: {exc}")
        move_file_safe(pdf_path, target.watch_dir / "failed")
        return False

    form_data = {
        "sample_name": meta["sample_name"],
        "machine_code": target.machine_code,
        "analyst_name": meta["analyst_name"],
        "sha256_checksum": meta["sha256_checksum"],
        "pdf_original_filename": meta["pdf_original_filename"],
        "raw_metadata_json": json.dumps({"raw_text_excerpt": meta["raw_text_excerpt"]}),
    }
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
                f"[INGEST OK] {pdf_path.name} -> {target.machine_code} | "
                f"Sample={res_json.get('sample_name')} | Status={res_json.get('match_status')} | "
                f"SHA256={meta['sha256_checksum'][:12]}..."
            )
            retry_queue.remove(str(pdf_path))
            move_file_safe(pdf_path, target.watch_dir / "processed")
            return True

        if resp.status_code >= 500:
            print(f"[RETRY QUEUED] Server {resp.status_code}: {resp.text}")
            retry_queue.enqueue(str(pdf_path), target.machine_code, target.instrument_type)
            return False

        print(f"[INGEST REJECTED] {pdf_path.name} ({resp.status_code}): {resp.text}")
        retry_queue.remove(str(pdf_path))
        move_file_safe(pdf_path, target.watch_dir / "failed")
        return False

    except requests.RequestException as exc:
        print(f"[NETWORK RETRY QUEUED] {pdf_path.name}: {exc}")
        retry_queue.enqueue(str(pdf_path), target.machine_code, target.instrument_type)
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
) -> int:
    processed_count = 0
    # 1. Drain retry queue first
    for item in list(retry_queue.items):
        p = Path(item["file_path"])
        t = next((x for x in targets if x.machine_code == item["machine_code"]), None)
        if t and p.exists():
            if ingest_pdf_file(p, t, api_url, api_key, retry_queue, stable_wait):
                processed_count += 1
        elif not p.exists():
            retry_queue.remove(item["file_path"])

    # 2. Poll top-level PDFs in each watch directory
    for target in targets:
        target.watch_dir.mkdir(parents=True, exist_ok=True)
        (target.watch_dir / "processed").mkdir(exist_ok=True)
        (target.watch_dir / "failed").mkdir(exist_ok=True)
        for pdf_file in sorted(target.watch_dir.glob("*.pdf")):
            if ingest_pdf_file(pdf_file, target, api_url, api_key, retry_queue, stable_wait):
                processed_count += 1
    return processed_count


def main() -> None:
    parser = argparse.ArgumentParser(description="Balatif CSV Lab PDF Watcher Agent")
    parser.add_argument("--api-url", default=os.getenv("BALATIF_API_URL", "http://localhost:4000"))
    parser.add_argument("--api-key", default=os.getenv("AGENT_API_KEY", "balatif-agent-secret-key-2026"))
    parser.add_argument("--machine-code", help="Single machine code override (e.g. HPLC-03)")
    parser.add_argument("--instrument-type", default="HPLC", help="Instrument type (HPLC/POLARIMETER/SPEKTRO/TITRASI/FTIR)")
    parser.add_argument("--watch-dir", help="Single watch folder path override")
    parser.add_argument("--poll-interval", type=float, default=float(os.getenv("POLL_INTERVAL_SEC", "5")))
    parser.add_argument("--once", action="store_true", help="Scan once and exit")
    args = parser.parse_args()

    targets: List[WatchTarget] = []
    if args.machine_code and args.watch_dir:
        targets.append(
            WatchTarget(
                machine_code=args.machine_code.upper(),
                instrument_type=args.instrument_type.upper(),
                watch_dir=Path(args.watch_dir),
            )
        )
    else:
        raw_json = os.getenv(
            "WATCH_TARGETS_JSON",
            '[{"machine_code":"HPLC-03","instrument_type":"HPLC","watch_dir":"./watch_folders/HPLC-03"}]',
        )
        for entry in json.loads(raw_json):
            targets.append(
                WatchTarget(
                    machine_code=entry["machine_code"].upper(),
                    instrument_type=entry.get("instrument_type", "HPLC").upper(),
                    watch_dir=Path(entry["watch_dir"]),
                )
            )

    retry_queue = RetryQueue(Path(os.getenv("RETRY_QUEUE_FILE", "./retry_queue.json")))
    stable_wait = 0.1 if args.once else float(os.getenv("FILE_STABLE_WAIT_SEC", "1.0"))

    if args.once:
        count = scan_once(targets, args.api_url, args.api_key, retry_queue, stable_wait)
        print(f"[WATCHER --once] Completed scan. Processed={count}")
        return

    observers: List[Observer] = []
    for target in targets:
        target.watch_dir.mkdir(parents=True, exist_ok=True)
        obs = Observer()
        obs.schedule(
            PdfEventHandler(target, args.api_url, args.api_key, retry_queue, stable_wait),
            str(target.watch_dir),
            recursive=False,
        )
        obs.start()
        observers.append(obs)
        print(f"[WATCHER STARTED] {target.machine_code} ({target.instrument_type}) -> {target.watch_dir}")

    try:
        while True:
            scan_once(targets, args.api_url, args.api_key, retry_queue, stable_wait)
            time.sleep(args.poll_interval)
    except KeyboardInterrupt:
        for obs in observers:
            obs.stop()
        for obs in observers:
            obs.join()


if __name__ == "__main__":
    main()
