"""
Balatif CSV Production HMI Sync Agent
Modular adapters for synchronizing production machine HMI logs:
  1. CsvExportAdapter: reads CSV export logs from HMI USB/shared folder
  2. ModbusOpcUaAdapter: stub ready for Modbus TCP / OPC-UA PLC registers
  3. SimulatorAdapter (--simulate): generates realistic 3-stream HMI test logs
Posts logs to POST /api/production/hmi-sync with X-Agent-Api-Key.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import os
import shutil
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import requests

WIB = timezone(timedelta(hours=7))


def now_wib_str(offset_minutes: int = 0) -> str:
    dt = datetime.now(WIB) + timedelta(minutes=offset_minutes)
    return dt.strftime("%Y-%m-%d %H:%M:%S.000")


class BaseHmiAdapter:
    def fetch_logs(self) -> List[Dict[str, Any]]:
        raise NotImplementedError


class SimulatorAdapter(BaseHmiAdapter):
    def __init__(self, machine_code: str, batch_no: str, counter_value: int = 19800) -> None:
        self.machine_code = machine_code.upper()
        self.batch_no = batch_no.upper()
        self.counter_value = counter_value

    def fetch_logs(self) -> List[Dict[str, Any]]:
        return [
            {
                "machine_code": self.machine_code,
                "batch_no": self.batch_no,
                "log_type": "AUDIT_CONTROL",
                "event_code": "PUNCH-CLEAR-01",
                "description": "Pembongkaran & pembersihan Punch & Die terkonfirmasi pada panel HMI (Line Clearance)",
                "event_time": now_wib_str(-120),
                "raw_payload_json": {"source": "SIMULATOR", "operator_panel": "HMI-01"},
            },
            {
                "machine_code": self.machine_code,
                "batch_no": self.batch_no,
                "log_type": "ALARM_HISTORY",
                "event_code": "ALM-COMP-HIGH",
                "description": "Alarm tekanan kompresi tinggi 22.4 kN — diverter reject aktif otomatis",
                "event_time": now_wib_str(-45),
                "raw_payload_json": {"source": "SIMULATOR", "peak_force_kn": 22.4},
            },
            {
                "machine_code": self.machine_code,
                "batch_no": self.batch_no,
                "log_type": "COUNTER",
                "event_code": "CNT-FINAL",
                "description": f"Total produksi kumulatif HMI untuk batch {self.batch_no}",
                "counter_value": self.counter_value,
                "production_rate": 1250.0,
                "event_time": now_wib_str(0),
                "raw_payload_json": {"source": "SIMULATOR", "unit": "tablets"},
            },
        ]


class CsvExportAdapter(BaseHmiAdapter):
    def __init__(self, export_dir: Path) -> None:
        self.export_dir = export_dir
        self.last_file_sha256: Optional[str] = None

    def fetch_logs(self) -> List[Dict[str, Any]]:
        self.export_dir.mkdir(parents=True, exist_ok=True)
        processed_dir = self.export_dir / "processed"
        processed_dir.mkdir(exist_ok=True)

        logs: List[Dict[str, Any]] = []
        files = sorted(
            [p for p in self.export_dir.iterdir() if p.is_file() and p.suffix.lower() in (".csv", ".txt")]
        )
        for csv_path in files:
            raw_bytes = csv_path.read_bytes()
            file_sha = hashlib.sha256(raw_bytes).hexdigest()
            self.last_file_sha256 = file_sha
            text = raw_bytes.decode("utf-8-sig", errors="replace")
            first_line = text.splitlines()[0] if text.splitlines() else ""
            delimiter = ";" if (";" in first_line and "," not in first_line) else ","

            reader = csv.DictReader(text.splitlines(), delimiter=delimiter)
            for row in reader:
                if not row.get("machine_code") or not row.get("batch_no"):
                    continue
                logs.append(
                    {
                        "machine_code": row["machine_code"].strip().upper(),
                        "batch_no": row["batch_no"].strip().upper(),
                        "log_type": (row.get("log_type") or "COUNTER").strip().upper(),
                        "event_code": row.get("event_code") or None,
                        "description": (row.get("description") or "").strip(),
                        "counter_value": float(row["counter_value"]) if row.get("counter_value") else None,
                        "production_rate": float(row["production_rate"]) if row.get("production_rate") else None,
                        "event_time": (row.get("event_time") or now_wib_str(0)).strip(),
                        "raw_payload_json": {"source_file": csv_path.name, "source_file_sha256": file_sha},
                    }
                )
            shutil.move(str(csv_path), str(processed_dir / csv_path.name))
        return logs


class ModbusOpcUaAdapter(BaseHmiAdapter):
    """
    Production adapter stub for Balatif's 3 HMI machines (Fette 1200i Modbus TCP,
    Korsch XL 100 OPC-UA, Diosna P/VAC 100). Install pymodbus / asyncua and
    map holding registers / OPC-UA node IDs per machine manual.
    """

    def __init__(self, protocol: str, endpoint: str, machine_code: str, batch_no: str) -> None:
        self.protocol = protocol
        self.endpoint = endpoint
        self.machine_code = machine_code
        self.batch_no = batch_no

    def fetch_logs(self) -> List[Dict[str, Any]]:
        raise NotImplementedError(
            f"Configure {self.protocol} register/node mapping for {self.machine_code} at {self.endpoint}"
        )


def push_hmi_logs(
    logs: List[Dict[str, Any]],
    api_url: str,
    api_key: str,
    source_type: str = "AGENT",
    source_file_sha256: Optional[str] = None,
) -> Dict[str, Any]:
    endpoint = f"{api_url.rstrip('/')}/api/production/hmi-sync"
    payload: Dict[str, Any] = {"logs": logs, "source_type": source_type}
    if source_file_sha256:
        payload["source_file_sha256"] = source_file_sha256
    resp = requests.post(
        endpoint,
        headers={"X-Agent-Api-Key": api_key, "Content-Type": "application/json"},
        json=payload,
        timeout=30,
    )
    resp.raise_for_status()
    return resp.json()


def main() -> None:
    parser = argparse.ArgumentParser(description="Balatif CSV Production HMI Sync Agent")
    parser.add_argument("--api-url", default=os.getenv("BALATIF_API_URL", "http://localhost:4000"))
    parser.add_argument("--api-key", default=os.getenv("AGENT_API_KEY", "balatif-agent-secret-key-2026"))
    parser.add_argument("--simulate", action="store_true", help="Run simulator adapter")
    parser.add_argument("--machine", default=os.getenv("HMI_DEFAULT_MACHINE", "TBL-HMI-01"))
    parser.add_argument("--batch", default="B261205SIM")
    parser.add_argument("--counter", type=int, default=19800)
    parser.add_argument("--csv-dir", default=os.getenv("HMI_CSV_WATCH_DIR", "./hmi_exports"))
    args = parser.parse_args()

    adapter: BaseHmiAdapter
    if args.simulate:
        adapter = SimulatorAdapter(args.machine, args.batch, args.counter)
    else:
        adapter = CsvExportAdapter(Path(args.csv_dir))

    logs = adapter.fetch_logs()
    if not logs:
        print("[HMI SYNC] Tidak ada log HMI baru untuk disinkronkan.")
        return

    source_sha = getattr(adapter, "last_file_sha256", None)
    result = push_hmi_logs(logs, args.api_url, args.api_key, source_type="AGENT", source_file_sha256=source_sha)
    print(f"[HMI SYNC OK] Synced={result.get('synced_count')} log(s) -> {args.machine} Batch {args.batch}")


if __name__ == "__main__":
    main()
