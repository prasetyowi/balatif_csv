"""
PDF Parser v3 untuk Laporan Instrumen Laboratorium Balatif.
Mendukung deteksi template PDF lintas instrumen dan pencocokan mesin/instrumen
berdasarkan nama file (mis. 'JASCO P-2000_XXXXX.pdf' -> 'JASCO P-2000'):
- Waters Empower HPLC (2 kolom 'SAMPLE INFORMATION', mis. HPLC-03_XXXXX.pdf)
- JASCO P-2000 Polarimeter (2 kolom '[Data Information]/[Comments]' + tabel Optical Rotation, mis. JASCO P-2000_XXXXX.pdf)
- Pola kustom tambahan via instrument_patterns.json
Serta menghitung SHA-256 checksum untuk integritas CSV BPOM.
"""

from __future__ import annotations

import hashlib
import json
import re
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional

DEFAULT_PATTERNS_PATH = Path(__file__).resolve().parent / "instrument_patterns.json"

# Beberapa PDF (mis. ekspor JASCO P-2000 / font tabular) memakai Unicode PUA untuk angka & titik
_PUA_DIGIT_TRANSLATION = str.maketrans(
    {
        "\ue071": "0",
        "\ue072": "1",
        "\ue073": "2",
        "\ue074": "3",
        "\ue075": "4",
        "\ue076": "5",
        "\ue077": "6",
        "\ue078": "7",
        "\ue079": "8",
        "\ue07a": "9",
        "\ue094": ".",
    }
)


def compute_sha256(file_path: Path) -> str:
    h = hashlib.sha256()
    with open(file_path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def _normalize_pdf_text(text: str) -> str:
    return text.translate(_PUA_DIGIT_TRANSLATION)


def extract_text_from_pdf(file_path: Path) -> str:
    try:
        import pdfplumber

        with pdfplumber.open(str(file_path)) as pdf:
            txt = "\n".join(page.extract_text() or "" for page in pdf.pages).strip()
            if txt:
                return _normalize_pdf_text(txt)
    except Exception:
        pass

    from pypdf import PdfReader

    reader = PdfReader(str(file_path))
    txt = "\n".join(page.extract_text() or "" for page in reader.pages).strip()
    return _normalize_pdf_text(txt)


def _match_field(text: str, patterns: List[str], default: str = "") -> str:
    for pat in patterns:
        m = re.search(pat, text, re.IGNORECASE | re.MULTILINE)
        if m:
            return m.group(1).strip()
    return default


def _parse_wib_to_sql_datetime2(raw_dt: str) -> Optional[str]:
    raw = raw_dt.replace("WIB", "").strip()
    if not raw:
        return None
    raw_no_tz = re.sub(r"([+-]\d{2}:?\d{2}|Z)$", "", raw).strip()
    for fmt in (
        "%d/%m/%Y %H:%M:%S",
        "%d/%m/%Y %H:%M",
        "%Y-%m-%dT%H:%M:%S",
        "%Y-%m-%d %H:%M:%S",
        "%Y-%m-%d %H:%M",
    ):
        try:
            dt = datetime.strptime(raw_no_tz, fmt)
            return dt.strftime("%Y-%m-%d %H:%M:%S.000")
        except ValueError:
            continue
    return None


def _to_float(raw_val: str, default: Optional[float] = None) -> Optional[float]:
    if not raw_val:
        return default
    m = re.search(r"(-?[0-9]+(?:[.,][0-9]+)?)", raw_val)
    if not m:
        return default
    try:
        return float(m.group(1).replace(",", "."))
    except ValueError:
        return default


def extract_machine_from_filename(file_path: Path) -> str:
    """
    Ambil nama mesin/instrumen dari nama file saja (bagian sebelum '_').
    Contoh: 'JASCO P-2000_XXXXX.pdf' -> 'JASCO P-2000'.
    Jika tidak ada '_' dan nama file persis mengacu ke JASCO P-2000, kembalikan 'JASCO P-2000'.
    """
    stem = file_path.stem.strip()
    if not stem:
        return ""
    if "_" in stem:
        prefix = stem.split("_", 1)[0].strip()
        if prefix:
            return prefix
    if re.fullmatch(r"JASCO\s*P-?2000", stem, re.IGNORECASE):
        return "JASCO P-2000"
    return ""


def detect_instrument_type(
    text: str = "",
    hint: str = "",
    file_path: Optional[Path] = None,
) -> str:
    """Cocokkan jenis instrumen berdasarkan nama file saja (dengan hint sebagai fallback)."""
    raw_name = ""
    if file_path is not None:
        raw_name = extract_machine_from_filename(file_path) or file_path.stem.strip()

    cleaned_name = raw_name.strip().upper()
    if cleaned_name:
        if re.search(r"JASCO\s*P-?2000|P-?2000", cleaned_name):
            return "JASCO P-2000"
        if "HPLC" in cleaned_name:
            return "HPLC"
        if "POL" in cleaned_name:
            return "POLARIMETER"
        if "UV" in cleaned_name or "SPEKTRO" in cleaned_name:
            return "SPEKTRO"
        if "TIT" in cleaned_name:
            return "TITRASI"
        if "FTIR" in cleaned_name:
            return "FTIR"
        if file_path is not None and "_" in file_path.stem:
            return cleaned_name

    cleaned_hint = hint.strip().upper()
    if cleaned_hint in ("JASCO P-2000", "JASCO_P2000", "JASCO_JASCO P-2000", "POLARIMETER"):
        return "JASCO P-2000"
    if cleaned_hint and cleaned_hint != "AUTO":
        return cleaned_hint
    return "HPLC"


def _detect_pdf_layout_template(
    text: str,
    detected_type: str,
    file_path: Optional[Path] = None,
    hint: str = "",
) -> str:
    """
    Pilih parser isi teks PDF tanpa mengubah hasil pencocokan mesin/instrumen dari nama file.
    Jika nama file tidak memberi petunjuk eksplisit (tanpa prefix '_'), gunakan konten teks PDF sebagai fallback layout.
    """
    if detected_type == "JASCO P-2000":
        return "JASCO P-2000"

    has_explicit_hplc_name = (
        (file_path is not None and "HPLC" in file_path.stem.upper())
        or (hint.strip().upper() == "HPLC")
    )
    if detected_type == "HPLC" and has_explicit_hplc_name:
        return "HPLC"

    if re.search(
        r"JASCO\s*P-?2000|Optical\s*Rotation\s*Monitor|Specific\s*Optical\s*Rotation|Model\s*Name\s*[:\-]?\s*P-?2000",
        text,
        re.IGNORECASE,
    ):
        return "JASCO P-2000"
    return "HPLC"


def _parse_jasco_p2000(
    text: str,
    file_path: Path,
    checksum: str,
    extra_patterns: Dict[str, List[str]],
    filename_machine: str = "",
) -> Dict[str, Any]:
    sample_name = _match_field(
        text,
        [
            r"Sample\s*name\s*[:\-]?\s*(.+?)(?:\n|$)",
            *extra_patterns.get("sample_name", []),
        ],
        default=file_path.stem,
    )

    result_id = _match_field(
        text,
        [
            r"\bID\s*=\s*([A-Za-z0-9_\-]+)",
            r"Result\s*ID\s*[:\-]\s*([A-Za-z0-9_\-]+)",
            *extra_patterns.get("result_id", []),
        ],
        default=f"JASCO P-2000-{checksum[:8].upper()}",
    )

    instrument_name_in_pdf = _match_field(
        text,
        [
            r"Instrument\s*Name\s*[:\-]?\s*(.+?)(?=\s+Workgroup\b|\n|$)",
            *extra_patterns.get("instrument_code", []),
        ],
        default="",
    )
    model_name = _match_field(
        text,
        [r"Model\s*Name\s*[:\-]?\s*(.+?)(?=\s+Division\b|\n|$)"],
        default="P-2000",
    )
    serial_no = _match_field(
        text,
        [r"Serial\s*No\.?\s*[:\-]?\s*([A-Za-z0-9_\-]+)"],
        default="",
    )

    analyst_name = _match_field(
        text,
        [
            r"Username\s*[:\-]?\s*(.+?)(?:\n|$)",
            r"Creation\s+(?!Date\b)(.+?)(?:\n|$)",
            *extra_patterns.get("analyst_name", []),
        ],
        default="Unknown Analyst",
    )

    creation_date_raw = _match_field(
        text,
        [
            r"Creation\s*Date\s*[:\-]?\s*(\d{2}/\d{2}/\d{4}\s+\d{2}:\d{2}(?::\d{2})?)",
            *extra_patterns.get("analyzed_at", []),
        ],
        default="",
    )
    analyzed_at = _parse_wib_to_sql_datetime2(creation_date_raw)

    temperature_c = _to_float(
        _match_field(text, [r"Temperature\s*[:\-]?\s*([0-9.,]+)\s*C"], default="")
    )
    wavelength_nm = _to_float(
        _match_field(text, [r"Monitor\s*wavelength\s*[:\-]?\s*([0-9.,]+)\s*nm"], default="")
    )
    mode = _match_field(text, [r"^\s*Mode\b\s*[:\-]?\s+(.+?)(?:\n|$)"], default="")
    path_length_mm = _to_float(
        _match_field(text, [r"Path\s*Length\s*[:\-]?\s*([0-9.,]+)\s*mm"], default="")
    )
    concentration = _match_field(text, [r"Concentration\s*[:\-]?\s*(.+?)(?:\n|$)"], default="")
    parameter_file = _match_field(text, [r"Parameter\s*file\s*:\s*(.+?)(?:\n|$)"], default="")

    # Ekstrak baris hasil Specific Optical Rotation dari halaman 2
    specific_or_results: List[Dict[str, Any]] = []
    sor_section = re.split(r"Specific\s+Optical\s+Rotation\s+Results", text, flags=re.IGNORECASE)
    if len(sor_section) > 1:
        for m in re.finditer(
            r"^\s*(\d+)\s+(-?\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s*$",
            sor_section[1],
            re.MULTILINE,
        ):
            specific_or_results.append(
                {
                    "no": int(m.group(1)),
                    "specific_or": float(m.group(2)),
                    "path_length_mm": float(m.group(3)),
                    "concentration_wv": float(m.group(4)),
                    "water_content_pct": float(m.group(5)),
                    "factor": float(m.group(6)),
                }
            )

    matched_code = filename_machine.strip().upper() if filename_machine else ""

    extra_metadata = {
        "template": "JASCO P-2000",
        "instrument_name_in_pdf": instrument_name_in_pdf,
        "model_name": model_name,
        "serial_no": serial_no,
        "temperature_c": temperature_c,
        "wavelength_nm": wavelength_nm,
        "mode": mode,
        "path_length_mm": path_length_mm,
        "concentration": concentration,
        "parameter_file": parameter_file,
        "specific_or_results": specific_or_results,
    }

    return {
        "sample_name": sample_name,
        "result_id": result_id,
        "detected_instrument_type": "JASCO P-2000",
        "detected_instrument_code": matched_code,
        "analyst_name": analyst_name,
        "vial_no": None,
        "injection_no": None,
        "injection_volume": None,
        "run_time_min": None,
        "analyzed_at": analyzed_at,
        "acq_method_set": mode,
        "processing_method": parameter_file,
        "channel_name": f"{int(wavelength_nm)} nm" if wavelength_nm is not None else "",
        "extra_metadata": extra_metadata,
        "pdf_original_filename": file_path.name,
        "sha256_checksum": checksum,
        "raw_text_excerpt": text[:1500],
    }


def _parse_hplc_waters(
    text: str,
    file_path: Path,
    checksum: str,
    extra_patterns: Dict[str, List[str]],
    filename_machine: str = "",
) -> Dict[str, Any]:
    sample_name = _match_field(
        text,
        [
            r"Sample\s*Name\s*[:\-]\s*(.+?)(?=\s+Acquired\s*By\s*:|\n|$)",
            r"Sample\s*Set\s*Name\s*[:\-]\s*(.+?)(?=\s+Proc\.|\n|$)",
            *extra_patterns.get("sample_name", []),
        ],
        default=file_path.stem.split("_", 1)[1].strip() if "_" in file_path.stem else file_path.stem,
    )

    analyst_name = _match_field(
        text,
        [
            r"Acquired\s*By\s*[:\-]\s*(.+?)(?:\n|$)",
            r"Analyst(?:\s*Name)?\s*[:\-]\s*(.+?)(?:\n|$)",
            *extra_patterns.get("analyst_name", []),
        ],
        default="Unknown Analyst",
    )

    vial_no = _match_field(
        text,
        [
            r"Vial(?:\s*No\.?)?\s*[:\-]\s*(.+?)(?=\s+Acq\.\s*Method|\n|$)",
            *extra_patterns.get("vial_no", []),
        ],
        default="1",
    )

    injection_raw = _match_field(
        text,
        [
            r"Injection\s*(?:#|No\.?)?\s*[:\-]\s*(.+?)(?=\s+Date\s*Processed|\n|$)",
            *extra_patterns.get("injection_no", []),
        ],
        default="1",
    )
    first_inj = re.search(r"(\d+)", injection_raw)
    injection_no = first_inj.group(1) if first_inj else "1"

    inj_vol_raw = _match_field(
        text,
        [
            r"Injection\s*Volume\s*[:\-]\s*(.+?)(?=\s+Processing\s*Method|\n|$)",
            *extra_patterns.get("injection_volume", []),
        ],
        default="10.00",
    )
    injection_volume = _to_float(inj_vol_raw, default=10.0)

    run_time_raw = _match_field(
        text,
        [
            r"Run\s*Time\s*[:\-]\s*([0-9]+(?:[.,][0-9]+)?)",
            *extra_patterns.get("run_time_min", []),
        ],
        default="10.0",
    )
    run_time_min = _to_float(run_time_raw, default=10.0)

    date_acq_raw = _match_field(
        text,
        [
            r"Date\s*Acquired\s*[:\-]\s*(.+?)(?:\n|$)",
            *extra_patterns.get("analyzed_at", []),
        ],
        default="",
    )
    analyzed_at = _parse_wib_to_sql_datetime2(date_acq_raw)

    acq_method = _match_field(text, [r"Acq\.\s*Method\s*Set\s*[:\-]\s*(.+?)(?:\n|$)"], default="")
    proc_method = _match_field(text, [r"Processing\s*Method\s*[:\-]\s*(.+?)(?:\n|$)"], default="")
    channel_name = _match_field(text, [r"Channel\s*Name\s*[:\-]\s*(.+?)(?:\n|$)"], default="")

    instrument_name_in_pdf = _match_field(
        text,
        [r"Instrument\s*(?:Unit|Code|ID)?\s*[:\-]\s*([A-Za-z0-9_\-]+)"],
        default="",
    )
    matched_code = filename_machine.strip().upper() if filename_machine else ""

    result_id = _match_field(
        text,
        [r"Result\s*ID\s*[:\-]\s*([A-Za-z0-9_\-]+)", *extra_patterns.get("result_id", [])],
        default="",
    )
    if not result_id:
        result_id = proc_method if proc_method else f"RID-{checksum[:8].upper()}"

    return {
        "sample_name": sample_name,
        "result_id": result_id,
        "detected_instrument_type": "HPLC",
        "detected_instrument_code": matched_code,
        "analyst_name": analyst_name,
        "vial_no": vial_no[:60] if vial_no else None,
        "injection_no": str(injection_no),
        "injection_volume": injection_volume,
        "run_time_min": run_time_min,
        "analyzed_at": analyzed_at,
        "acq_method_set": acq_method,
        "processing_method": proc_method,
        "channel_name": channel_name,
        "extra_metadata": {
            "template": "HPLC_WATERS",
            "instrument_name_in_pdf": instrument_name_in_pdf,
            "injection_raw": injection_raw,
            "acq_method_set": acq_method,
            "processing_method": proc_method,
            "channel_name": channel_name,
        },
        "pdf_original_filename": file_path.name,
        "sha256_checksum": checksum,
        "raw_text_excerpt": text[:1500],
    }


def parse_lab_pdf(
    file_path: Path,
    instrument_type: str = "AUTO",
    patterns_path: Optional[Path] = None,
) -> Dict[str, Any]:
    text = extract_text_from_pdf(file_path)
    checksum = compute_sha256(file_path)
    filename_machine = extract_machine_from_filename(file_path)
    detected_type = detect_instrument_type(text=text, hint=instrument_type, file_path=file_path)
    layout_template = _detect_pdf_layout_template(
        text,
        detected_type,
        file_path=file_path,
        hint=instrument_type,
    )

    extra_patterns: Dict[str, List[str]] = {}
    p_path = patterns_path or DEFAULT_PATTERNS_PATH
    if p_path.exists():
        try:
            all_patterns = json.loads(p_path.read_text(encoding="utf-8"))
            extra_patterns = all_patterns.get(detected_type, {})
        except Exception:
            extra_patterns = {}

    if layout_template == "JASCO P-2000":
        parsed = _parse_jasco_p2000(
            text,
            file_path,
            checksum,
            extra_patterns,
            filename_machine=filename_machine,
        )
    else:
        parsed = _parse_hplc_waters(
            text,
            file_path,
            checksum,
            extra_patterns,
            filename_machine=filename_machine,
        )

    parsed["detected_instrument_type"] = detected_type
    parsed["detected_instrument_code"] = filename_machine.strip().upper() if filename_machine else ""
    return parsed


if __name__ == "__main__":
    import sys

    if len(sys.argv) < 2:
        print("Usage: python pdf_parser.py <path-to-pdf> [instrument_type]")
        sys.exit(1)
    itype = sys.argv[2] if len(sys.argv) > 2 else "AUTO"
    print(json.dumps(parse_lab_pdf(Path(sys.argv[1]), itype), indent=2))