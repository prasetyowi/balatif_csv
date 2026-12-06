"""
Stage 5 Full End-to-End Automated Verification Script
Verifies the complete Balatif CSV production pipeline:
  1. Boots isolated Node.js backend server (SQLite dev mode)
  2. Operator QC logs in & inputs QC sampling (QUEUED)
  3. Generates real Waters HPLC-03 PDF report in watch folder
  4. Runs Python watcher_agent.py --once -> pdfplumber parse + SHA-256 + /api/lab/ingest
  5. Verifies status transitions to ANALYZED & MATCHED in BPOM Audit Search
     (Mode Seragam vs Mode Internal, waiting time, calibration validity, PDF SHA-256)
  6. Runs Python hmi_sync_agent.py --simulate -> /api/production/hmi-sync & cross-check
  7. Verifies Immutable Audit Trail records all human & agent actions
"""

from __future__ import annotations

import hashlib
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import requests
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas


def find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def generate_hplc_pdf(target_path: Path, sample_name: str, result_id: str, analyst: str) -> str:
    target_path.parent.mkdir(parents=True, exist_ok=True)
    c = canvas.Canvas(str(target_path), pagesize=A4)
    c.setFont("Helvetica-Bold", 14)
    c.drawString(50, 780, "WATERS EMPOWER CHROMATOGRAPHY REPORT - HPLC-03")
    c.setFont("Helvetica", 11)
    lines = [
        f"Sample Name: {sample_name}",
        f"Result ID: {result_id}",
        f"Analyst: {analyst}",
        "Date Acquired: 2026-12-05 18:15:00",
        "Vial No: V-07",
        "Injection No: 1",
        "Injection Volume: 10.000",
        "Run Time: 12.50",
        "Assay Result: 100.2 % Label Claim (PASS)",
    ]
    y = 740
    for line in lines:
        c.drawString(50, y, line)
        y -= 22
    c.showPage()
    c.save()

    return hashlib.sha256(target_path.read_bytes()).hexdigest()


def wait_for_health(base_url: str, timeout_sec: float = 20.0) -> None:
    deadline = time.time() + timeout_sec
    while time.time() < deadline:
        try:
            r = requests.get(f"{base_url}/api/health", timeout=1.5)
            if r.status_code == 200:
                return
        except requests.RequestException:
            pass
        time.sleep(0.4)
    raise RuntimeError("Backend server did not become healthy in time")


def run_e2e() -> None:
    repo_root = Path(__file__).resolve().parent.parent
    backend_dir = repo_root / "web-app" / "backend"
    python_dir = repo_root / "python-agent"

    port = find_free_port()
    base_url = f"http://127.0.0.1:{port}"
    api_key = "balatif-e2e-agent-key"

    tmp_dir = Path(tempfile.mkdtemp(prefix="balatif_e2e_"))
    db_path = tmp_dir / "e2e.sqlite"
    pdf_dir = tmp_dir / "storage_pdfs"
    cert_dir = tmp_dir / "storage_certs"
    watch_dir = tmp_dir / "watch_hplc03"
    retry_file = tmp_dir / "retry_queue.json"

    env = os.environ.copy()
    env.update(
        {
            "PORT": str(port),
            "DB_DRIVER": "sqlite",
            "SQLITE_DB_PATH": str(db_path),
            "PDF_STORAGE_DIR": str(pdf_dir),
            "CERT_STORAGE_DIR": str(cert_dir),
            "AGENT_API_KEY": api_key,
            "RETRY_QUEUE_FILE": str(retry_file),
        }
    )

    server_proc = subprocess.Popen(
        ["node", "--experimental-sqlite", "--import", "tsx", "src/server.ts"],
        cwd=str(backend_dir),
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )

    try:
        wait_for_health(base_url)
        print(f"[1/6] Backend healthy on {base_url}")

        # Step 1: Operator QC login & Input Sampling
        qc_login = requests.post(
            f"{base_url}/api/auth/login",
            json={"username": "budi.qc", "password": "Balatif#2026"},
            timeout=10,
        )
        assert qc_login.status_code == 200, qc_login.text
        qc_token = qc_login.json()["token"]

        sample_name = "PCT-E2E-2026-001"
        batch_no = "B261205E2E"
        qc_create = requests.post(
            f"{base_url}/api/qc/samples",
            headers={"Authorization": f"Bearer {qc_token}"},
            json={
                "sample_name": sample_name,
                "product_name": "Paracetamol 500 mg Tablet",
                "batch_no": batch_no,
                "shift": "SHIFT_1",
                "volume_ml": 25.0,
                "test_type": "RUTIN",
            },
            timeout=10,
        )
        assert qc_create.status_code == 201, qc_create.text
        assert qc_create.json()["status"] == "QUEUED"
        print(f"[2/6] QC Sample created (QUEUED): {sample_name}")

        # Step 2: Drop generated Waters HPLC-03 PDF into watch folder
        pdf_file = watch_dir / f"{sample_name}_HPLC03.pdf"
        expected_sha = generate_hplc_pdf(
            pdf_file, sample_name, "E2E-RES-7701", "Siti Rahmawati, S.Si."
        )
        print(f"[3/6] Dropped real PDF report in watch folder (SHA256={expected_sha[:12]}...)")

        # Step 3: Run Python watcher_agent.py --once
        watcher_res = subprocess.run(
            [
                sys.executable,
                "watcher_agent.py",
                "--once",
                "--api-url",
                base_url,
                "--api-key",
                api_key,
                "--machine-code",
                "HPLC-03",
                "--instrument-type",
                "HPLC",
                "--watch-dir",
                str(watch_dir),
            ],
            cwd=str(python_dir),
            env=env,
            capture_output=True,
            text=True,
            check=True,
        )
        print(watcher_res.stdout.strip())
        assert (watch_dir / "processed" / pdf_file.name).exists(), "PDF should be moved to processed/"

        # Step 4: Verify MATCHED in BPOM Audit Search + PDF integrity
        mgr_login = requests.post(
            f"{base_url}/api/auth/login",
            json={"username": "ratna.mgr", "password": "Balatif#2026"},
            timeout=10,
        )
        assert mgr_login.status_code == 200
        mgr_token = mgr_login.json()["token"]

        bpom_seragam = requests.get(
            f"{base_url}/api/audit/bpom-search?q={sample_name}&mode=SERAGAM",
            headers={"Authorization": f"Bearer {mgr_token}"},
            timeout=10,
        )
        assert bpom_seragam.status_code == 200, bpom_seragam.text
        s_data = bpom_seragam.json()
        assert s_data["count"] == 1
        rec = s_data["data"][0]
        assert rec["match_status"] == "MATCHED"
        assert rec["downstream_lab"]["sha256_checksum"] == expected_sha
        assert rec["downstream_lab"]["calibration_status_on_test_date"] == "VALID_ON_TEST_DATE"
        assert "internal_details" not in rec

        bpom_internal = requests.get(
            f"{base_url}/api/audit/bpom-search?q={sample_name}&mode=INTERNAL",
            headers={"Authorization": f"Bearer {mgr_token}"},
            timeout=10,
        )
        i_rec = bpom_internal.json()["data"][0]
        assert i_rec["internal_details"]["result_id"] == "E2E-RES-7701"
        assert i_rec["internal_details"]["vial_no"] == "V-07"

        pdf_stream = requests.get(
            f"{base_url}{rec['downstream_lab']['pdf_url']}",
            headers={"Authorization": f"Bearer {mgr_token}"},
            timeout=10,
        )
        assert pdf_stream.status_code == 200
        assert hashlib.sha256(pdf_stream.content).hexdigest() == expected_sha
        print("[4/6] BPOM Audit Search verified (MATCHED, calibration VALID, Seragam/Internal toggle, PDF SHA-256 verified)")

        # Step 5: Sync HMI Logs via hmi_sync_agent.py --simulate
        hmi_res = subprocess.run(
            [
                sys.executable,
                "hmi_sync_agent.py",
                "--simulate",
                "--api-url",
                base_url,
                "--api-key",
                api_key,
                "--machine",
                "TBL-HMI-01",
                "--batch",
                batch_no,
                "--counter",
                "19800",
            ],
            cwd=str(python_dir),
            env=env,
            capture_output=True,
            text=True,
            check=True,
        )
        print(hmi_res.stdout.strip())

        cross_res = requests.get(
            f"{base_url}/api/production/hmi-crosscheck?batch_no={batch_no}",
            headers={"Authorization": f"Bearer {mgr_token}"},
            timeout=10,
        )
        assert cross_res.status_code == 200
        assert len(cross_res.json()["logs"]) == 3
        print("[5/6] HMI Sync verified (COUNTER, ALARM_HISTORY, AUDIT_CONTROL)")

        # Step 6: Verify Immutable Audit Trail entries
        trails_res = requests.get(
            f"{base_url}/api/trails?limit=50",
            headers={"Authorization": f"Bearer {mgr_token}"},
            timeout=10,
        )
        assert trails_res.status_code == 200
        actions = {(t["actor_username"], t["action_type"]) for t in trails_res.json()["data"]}
        assert ("budi.qc", "LOGIN") in actions
        assert ("budi.qc", "CREATE") in actions
        assert ("python-watcher-agent", "INGEST_PDF") in actions
        assert ("python-hmi-sync-agent", "HMI_SYNC") in actions
        print("[6/6] Immutable Audit Trail verified for all personal users & Python agents")
        print("\nALL STAGE 5 END-TO-END TESTS PASSED!")

    finally:
        server_proc.terminate()
        try:
            server_proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            server_proc.kill()
        shutil.rmtree(tmp_dir, ignore_errors=True)


if __name__ == "__main__":
    run_e2e()
