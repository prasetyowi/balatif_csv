"""
PDF Parser v2 untuk Laporan Instrumen Laboratorium Balatif.
Mendukung format asli Waters Empower (2 kolom 'SAMPLE INFORMATION' seperti MYG_PK_TIFESTAN_261126.pdf)
sekaligus format 1 kolom standar, serta menghitung SHA-256 checksum untuk integritas CSV BPOM.
"""
import hashlib
import re
from datetime import datetime
from pathlib import Path
from typing import Dict, Any

def compute_sha256(file_path: Path) -> str:
    h = hashlib.sha256()
    with open(file_path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()

def extract_text_from_pdf(file_path: Path) -> str:
    try:
        import pdfplumber
        with pdfplumber.open(str(file_path)) as pdf:
            return "\n".join(page.extract_text() or "" for page in pdf.pages)
    except Exception:
        from pypdf import PdfReader
        reader = PdfReader(str(file_path))
        return "\n".join(page.extract_text() or "" for page in reader.pages)

def _match_field(text: str, patterns: list, default: str = "") -> str:
    for pat in patterns:
        m = re.search(pat, text, re.IGNORECASE | re.MULTILINE)
        if m:
            return m.group(1).strip()
    return default

def _parse_wib_to_iso(raw_dt: str) -> str:
    raw = raw_dt.replace("WIB", "").strip()
    for fmt in ("%d/%m/%Y %H:%M:%S", "%Y-%m-%dT%H:%M:%S%z", "%Y-%m-%d %H:%M:%S"):
        try:
            dt = datetime.strptime(raw, fmt)
            return dt.strftime("%Y-%m-%dT%H:%M:%S+07:00")
        except ValueError:
            continue
    return raw_dt.strip()

def parse_lab_pdf(file_path: Path) -> Dict[str, Any]:
    text = extract_text_from_pdf(file_path)
    checksum = compute_sha256(file_path)

    sample_name = _match_field(text, [
        r"Sample\s*Name\s*[:\-]\s*(.+?)(?=\s+Acquired\s*By\s*:|\n|$)",
        r"Sample\s*Set\s*Name\s*[:\-]\s*(.+?)(?=\s+Proc\.|\n|$)",
        r"Sample\s*ID\s*[:\-]\s*(.+?)(?:\n|$)"
    ], default=file_path.stem)

    analyst_name = _match_field(text, [
        r"Acquired\s*By\s*[:\-]\s*(.+?)(?:\n|$)",
        r"Analyst(?:\s*Name)?\s*[:\-]\s*(.+?)(?:\n|$)"
    ], default="Unknown Analyst")

    vial_no = _match_field(text, [
        r"Vial(?:\s*No\.?)?\s*[:\-]\s*(.+?)(?=\s+Acq\.\s*Method|\n|$)"
    ], default="1")

    injection_raw = _match_field(text, [
        r"Injection\s*(?:#|No\.?)?\s*[:\-]\s*(.+?)(?=\s+Date\s*Processed|\n|$)"
    ], default="1")
    first_inj = re.search(r"(\d+)", injection_raw)
    injection_no = int(first_inj.group(1)) if first_inj else 1

    injection_volume = _match_field(text, [
        r"Injection\s*Volume\s*[:\-]\s*(.+?)(?=\s+Processing\s*Method|\n|$)"
    ], default="10,00 ul")

    run_time_raw = _match_field(text, [
        r"Run\s*Time\s*[:\-]\s*([0-9]+[\.,]?[0-9]*)"
    ], default="10.0").replace(",", ".")
    run_time_min = float(run_time_raw) if run_time_raw.replace(".", "", 1).isdigit() else 10.0

    date_acq_raw = _match_field(text, [
        r"Date\s*Acquired\s*[:\-]\s*(.+?)(?:\n|$)"
    ], default="")
    analyzed_at = _parse_wib_to_iso(date_acq_raw) if date_acq_raw else None

    acq_method = _match_field(text, [r"Acq\.\s*Method\s*Set\s*[:\-]\s*(.+?)(?:\n|$)"], default="")
    proc_method = _match_field(text, [r"Processing\s*Method\s*[:\-]\s*(.+?)(?:\n|$)"], default="")
    channel_name = _match_field(text, [r"Channel\s*Name\s*[:\-]\s*(.+?)(?:\n|$)"], default="")

    instrument_code = _match_field(text, [
        r"Instrument\s*(?:Unit|Code|ID)?\s*[:\-]\s*([A-Za-z0-9_\-]+)"
    ], default="")
    if not instrument_code:
        if "2998" in channel_name or "Selang" in acq_method:
            instrument_code = "HPLC-2998"
        else:
            instrument_code = "HPLC-03"

    result_id = _match_field(text, [r"Result\s*ID\s*[:\-]\s*([A-Za-z0-9_\-]+)"], default="")
    if not result_id:
        result_id = proc_method if proc_method else f"RID-{checksum[:8].upper()}"

    return {
        "sampleName": sample_name,
        "resultId": result_id,
        "instrumentCode": instrument_code,
        "analystName": analyst_name,
        "vialNo": vial_no,
        "injectionNo": injection_no,
        "injectionVolume": injection_volume,
        "runTimeMin": run_time_min,
        "analyzedAt": analyzed_at,
        "acqMethodSet": acq_method,
        "processingMethod": proc_method,
        "channelName": channel_name,
        "pdfFilename": file_path.name,
        "sha256Checksum": checksum
    }

if __name__ == "__main__":
    import json, sys
    if len(sys.argv) < 2:
        print("Usage: python3 pdf_parser.py <path-to-pdf>")
        sys.exit(1)
    print(json.dumps(parse_lab_pdf(Path(sys.argv[1])), indent=2))
