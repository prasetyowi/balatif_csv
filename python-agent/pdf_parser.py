"""
PDF Parser v4 (4-Layer Canonical Standard) untuk Laporan Instrumen Laboratorium Balatif.
Mendukung Declarative Template Registry (python-agent/templates/*.json|yaml):
- waters_empower (Waters Empower HPLC)
- metrohm_kf (Metrohm Eco KF Titrator)
- kem_at710 (KEM AT-710 Auto Titrator, termasuk PUA Unicode mapping)
- jasco_ftir (JASCO FT/IR)
- jasco_p2000 (JASCO P-2000 Polarimeter)
Serta fallback eksplisit template_code="UNKNOWN" tanpa menebak nilai default palsu (ALCOA+).
"""

from __future__ import annotations

import hashlib
import json
import re
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

TEMPLATES_DIR = Path(__file__).resolve().parent / "templates"
DEFAULT_PATTERNS_PATH = Path(__file__).resolve().parent / "instrument_patterns.json"

# Beberapa PDF (KEM AT-710, JASCO FT/IR, JASCO P-2000) memakai Unicode PUA untuk angka & titik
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
        import logging
        import pdfplumber

        logging.getLogger("pdfminer").setLevel(logging.ERROR)
        with pdfplumber.open(str(file_path)) as pdf:
            txt = "\n".join(page.extract_text() or "" for page in pdf.pages).strip()
            if txt:
                return _normalize_pdf_text(txt)
    except Exception:
        pass

    try:
        from pypdf import PdfReader

        reader = PdfReader(str(file_path))
        txt = "\n".join(page.extract_text() or "" for page in reader.pages).strip()
        return _normalize_pdf_text(txt)
    except Exception:
        return ""


def load_templates(templates_dir: Optional[Path] = None) -> List[Dict[str, Any]]:
    tdir = templates_dir or TEMPLATES_DIR
    if not tdir.exists():
        return []
    loaded: List[Dict[str, Any]] = []
    for p in sorted(tdir.iterdir()):
        if p.suffix.lower() == ".json":
            try:
                loaded.append(json.loads(p.read_text(encoding="utf-8")))
            except Exception:
                continue
        elif p.suffix.lower() in (".yaml", ".yml"):
            try:
                import yaml  # type: ignore

                loaded.append(yaml.safe_load(p.read_text(encoding="utf-8")))
            except Exception:
                continue
    return loaded


def detect_template(text: str, templates: Optional[List[Dict[str, Any]]] = None) -> Tuple[Optional[Dict[str, Any]], str]:
    tpls = templates if templates is not None else load_templates()
    norm = text or ""
    for tpl in tpls:
        sig = tpl.get("signature") or {}
        all_of = sig.get("all_of") if isinstance(sig, dict) else sig
        if not all_of:
            continue
        if all(str(token) in norm for token in all_of):
            return tpl, str(tpl.get("template_code") or "UNKNOWN")
    return None, "UNKNOWN"


def _parse_iso8601_wib(raw_dt: Optional[str], date_formats: Optional[List[str]] = None) -> Optional[str]:
    if not raw_dt:
        return None
    raw = str(raw_dt).replace("WIB", "").strip()
    raw = re.sub(r"([+-]\d{2}:?\d{2}|Z)$", "", raw).strip()
    if not raw:
        return None
    formats = list(date_formats or []) + [
        "%Y-%m-%d %H:%M:%S",
        "%Y-%m-%d %H:%M",
        "%d/%m/%Y %H:%M:%S",
        "%d/%m/%Y %H:%M",
        "%m/%d/%Y %H:%M:%S",
        "%m/%d/%Y %H:%M",
        "%Y-%m-%dT%H:%M:%S",
    ]
    seen = set()
    for fmt in formats:
        if fmt in seen:
            continue
        seen.add(fmt)
        try:
            dt = datetime.strptime(raw, fmt)
            return dt.strftime("%Y-%m-%dT%H:%M:%S+07:00")
        except ValueError:
            continue
    return None


def _to_float(raw_val: Optional[str], default: Optional[float] = None) -> Optional[float]:
    if not raw_val:
        return default
    m = re.search(r"(-?[0-9]+(?:[.,][0-9]+)?)", str(raw_val))
    if not m:
        return default
    try:
        return float(m.group(1).replace(",", "."))
    except ValueError:
        return default


def _match_field(text: str, patterns: List[str]) -> Optional[str]:
    for pat in patterns:
        m = re.search(pat, text, re.IGNORECASE | re.MULTILINE)
        if m:
            val = m.group(1).strip()
            if val:
                return val
    return None


def extract_machine_from_filename(file_path: Path) -> str:
    stem = file_path.stem.strip()
    if not stem or "_" not in stem:
        return ""
    return stem.split("_", 1)[0].strip().upper()


def _make_param(
    param_name: str,
    value_num: Optional[float],
    value_text: str,
    unit: Optional[str] = None,
    is_primary: bool = False,
) -> Dict[str, Any]:
    return {
        "param_name": param_name,
        "value_num": value_num,
        "value_text": value_text,
        "unit": unit,
        "is_primary": is_primary,
    }


def _parse_waters_empower(text: str, file_path: Path, checksum: str, tpl: Dict[str, Any]) -> Dict[str, Any]:
    warnings: List[str] = []
    date_formats = tpl.get("date_formats", ["%d/%m/%Y %H:%M:%S", "%d/%m/%Y %H:%M"])

    sample_name = _match_field(
        text,
        [
            r"Sample\s*Name\s*:\s*(.+?)(?=\s+Acquired\s*By\s*:|\s*$)",
            r"Sample\s*Name\s+([^\r\n;]+?);\s*Vial",
        ],
    )
    analyst_name = _match_field(text, [r"Acquired\s*By\s*:\s*([^\r\n]+)"])
    if not analyst_name:
        warnings.append("ANALYST_BLANK_ON_REPORT")

    raw_date = _match_field(text, [r"Date\s*Acquired\s*:\s*([^\r\n]+)"])
    analyzed_at = _parse_iso8601_wib(raw_date, date_formats)
    if not analyzed_at:
        warnings.append("ANALYZED_AT_MISSING")

    method_name = _match_field(text, [r"Acq\.?\s*Method\s*Set\s*:\s*([^\r\n]+)"])
    vial_no = _match_field(text, [r"Vial\s*:\s*(.+?)(?=\s+Acq\.?\s*Method|\s*$)"])
    inj_raw = _match_field(text, [r"Injection\s*#\s*:\s*(.+?)(?=\s+Date\s*Processed|\s*$)"])
    inj_vol_raw = _match_field(text, [r"Injection\s*Volume\s*:\s*(.+?)(?=\s+Processing|\s*$)"])
    run_time_raw = _match_field(text, [r"Run\s*Time\s*:\s*(.+?)(?=\s+Channel\s*Name|\s*$)"])

    inj_vol_num = _to_float(inj_vol_raw)
    run_time_num = _to_float(run_time_raw)

    parameters: List[Dict[str, Any]] = []
    if vial_no:
        parameters.append(_make_param("Vial", _to_float(vial_no), vial_no, None, False))
    if inj_raw:
        parameters.append(_make_param("Injection #", _to_float(inj_raw), inj_raw, None, False))
    if inj_vol_raw:
        parameters.append(_make_param("Injection Volume", inj_vol_num, inj_vol_raw, "ul", True))
    if run_time_raw:
        parameters.append(_make_param("Run Time", run_time_num, run_time_raw, "min", False))

    raw_extracted = {
        "Sample Name": sample_name,
        "Acquired By": analyst_name,
        "Date Acquired": raw_date,
        "Acq. Method Set": method_name,
        "Vial": vial_no,
        "Injection #": inj_raw,
        "Injection Volume": inj_vol_raw,
        "Run Time": run_time_raw,
    }

    ts_part = (analyzed_at or "")[:19].replace("-", "").replace(":", "").replace("T", "")
    result_id = f"WATERS-{sample_name or 'SAMPLE'}-{ts_part or checksum[:8].upper()}"

    return {
        "schema_version": "1.0",
        "template_code": "waters_empower",
        "sample_name": sample_name,
        "result_id": result_id,
        "instrument_serial_no": None,
        "instrument_model": tpl.get("brand_model", "Waters Empower HPLC"),
        "analyst_name": analyst_name,
        "analyzed_at": analyzed_at,
        "method_name": method_name,
        "evaluation_status": "INFO",
        "pdf_filename": file_path.name,
        "sha256_checksum": checksum,
        "parameters": parameters,
        "warnings": warnings,
        "raw_extracted_json": raw_extracted,
        # Backward compatibility fields
        "vial_no": vial_no,
        "injection_no": inj_raw,
        "injection_volume": inj_vol_num,
        "run_time_min": run_time_num,
        "detected_instrument_type": "HPLC",
        "detected_instrument_code": extract_machine_from_filename(file_path),
        "pdf_original_filename": file_path.name,
        "raw_text_excerpt": text[:1500],
    }


def _parse_metrohm_kf(text: str, file_path: Path, checksum: str, tpl: Dict[str, Any]) -> Dict[str, Any]:
    warnings: List[str] = []
    date_formats = tpl.get("date_formats", ["%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M"])

    instrument_model = _match_field(text, [r"Instrument\s+name\s*:\s*([^\r\n]+)"])
    serial_no = _match_field(
        text,
        [r"Serial\s+number\s*:\s*([A-Za-z0-9-]+)(?=\s+Program\s+version|\s*$)"],
    )

    # Note: 'User name: 20:25:21 2026-11-27' has blank user followed by right-aligned clock timestamp
    raw_user_line = _match_field(text, [r"User\s+name\s*:\s*([^\r\n]*)"])
    analyst_name: Optional[str] = None
    if raw_user_line:
        cleaned_user = re.sub(r"\b\d{2}:\d{2}:\d{2}\s+\d{4}-\d{2}-\d{2}\b", "", raw_user_line).strip()
        if cleaned_user:
            analyst_name = cleaned_user
    if not analyst_name:
        warnings.append("ANALYST_BLANK_ON_REPORT")

    method_name = _match_field(text, [r"^Method\s+([^\r\n]+)"])
    raw_dt = _match_field(text, [r"Determination\s+time\s+([0-9]{4}-[0-9]{2}-[0-9]{2}\s+[0-9]{2}:[0-9]{2}:[0-9]{2})"])
    analyzed_at = _parse_iso8601_wib(raw_dt, date_formats)

    sample_name = _match_field(text, [r"^ID1\s+([^\r\n]+)"])
    sample_size_raw = _match_field(text, [r"Sample\s+size\s+([0-9.,]+\s*[A-Za-z]+)"])
    water_raw = _match_field(text, [r"R1\s*=\s*Water\s+([0-9.,]+\s*%)"])
    duration_raw = _match_field(text, [r"Duration\s+of\s+determination\s+([0-9.,]+\s*[A-Za-z]+)"])

    water_num = _to_float(water_raw)
    sample_size_num = _to_float(sample_size_raw)
    duration_num = _to_float(duration_raw)

    parameters: List[Dict[str, Any]] = []
    if water_raw:
        parameters.append(_make_param("Water", water_num, water_raw, "%", True))
    if sample_size_raw:
        parameters.append(_make_param("Sample size", sample_size_num, sample_size_raw, "g", False))
    if duration_raw:
        parameters.append(_make_param("Duration of determination", duration_num, duration_raw, "s", False))

    ts_compact = (analyzed_at or "")[:19].replace("-", "").replace(":", "").replace("T", "")
    result_id = f"METROHM-{serial_no or 'SN'}-{ts_compact or checksum[:8].upper()}"

    raw_extracted = {
        "Instrument name": instrument_model,
        "Serial number": serial_no,
        "User name": analyst_name,
        "Method": method_name,
        "Determination time": raw_dt,
        "ID1": sample_name,
        "Sample size": sample_size_raw,
        "R1 = Water": water_raw,
        "Duration of determination": duration_raw,
    }

    return {
        "schema_version": "1.0",
        "template_code": "metrohm_kf",
        "sample_name": sample_name,
        "result_id": result_id,
        "instrument_serial_no": serial_no,
        "instrument_model": instrument_model or "Eco KF Titrator",
        "analyst_name": analyst_name,
        "analyzed_at": analyzed_at,
        "method_name": method_name,
        "evaluation_status": "INFO",
        "pdf_filename": file_path.name,
        "sha256_checksum": checksum,
        "parameters": parameters,
        "warnings": warnings,
        "raw_extracted_json": raw_extracted,
        "detected_instrument_type": "KF_TITRATOR",
        "detected_instrument_code": extract_machine_from_filename(file_path),
        "pdf_original_filename": file_path.name,
        "raw_text_excerpt": text[:1500],
    }


def _parse_kem_at710(text: str, file_path: Path, checksum: str, tpl: Dict[str, Any]) -> Dict[str, Any]:
    warnings: List[str] = []
    date_formats = tpl.get("date_formats", ["%m/%d/%Y %H:%M", "%m/%d/%Y %H:%M:%S"])

    model_serial = _match_field(
        text,
        [r"Model\s*/\s*Serial\s*No\.?\s*:\s*(.+?)(?=\s+Titration\s+time|\s*$)"],
    )
    instrument_model: Optional[str] = None
    serial_no: Optional[str] = None
    if model_serial and "/" in model_serial:
        parts = [p.strip() for p in model_serial.split("/", 1)]
        instrument_model, serial_no = parts[0], parts[1]

    analyst_name = _match_field(text, [r"Operator\s*:\s*([^\r\n]+)"])
    if not analyst_name:
        warnings.append("ANALYST_BLANK_ON_REPORT")

    raw_dt = _match_field(text, [r"Date\s*&\s*Time\s*:\s*([0-9]{2}/[0-9]{2}/[0-9]{4}\s+[0-9]{2}:[0-9]{2})"])
    analyzed_at = _parse_iso8601_wib(raw_dt, date_formats)

    method_name = _match_field(text, [r"Method\s+filename\s*:\s*([^\r\n]+)"])
    sample_name = _match_field(text, [r"Sample\s+name\s*:\s*([^\r\n]+)"])
    sample_size_raw = _match_field(text, [r"Sample\s+size\s*:\s*([^\r\n]+)"])
    final_vol_raw = _match_field(text, [r"Final\s+volume\s*:\s*([^\r\n]+)"])

    # CO1 [%] value appears on the line after [%] under [Result]
    co1_raw = _match_field(
        text,
        [r"\[Result\]\s*[\r\n]+\s*CO1[^\r\n]*[\r\n]+\s*\[%\]\s*[\r\n]+\s*([0-9.,]+)"],
    )
    co1_num = _to_float(co1_raw)

    parameters: List[Dict[str, Any]] = []
    if co1_raw is not None:
        parameters.append(_make_param("CO1 [%]", co1_num, f"{co1_raw} %", "%", True))
    if sample_size_raw:
        parameters.append(_make_param("Sample size", _to_float(sample_size_raw), sample_size_raw, "mg", False))
    if final_vol_raw:
        parameters.append(_make_param("Final volume", _to_float(final_vol_raw), final_vol_raw, "mL", False))

    ts_compact = (analyzed_at or "")[:19].replace("-", "").replace(":", "").replace("T", "")
    result_id = f"KEM-{serial_no or 'SN'}-{ts_compact or checksum[:8].upper()}"

    raw_extracted = {
        "Model / Serial No.": model_serial,
        "Operator": analyst_name,
        "Date & Time": raw_dt,
        "Method filename": method_name,
        "Sample name": sample_name,
        "Sample size": sample_size_raw,
        "Final volume": final_vol_raw,
        "CO1 [%]": co1_raw,
    }

    return {
        "schema_version": "1.0",
        "template_code": "kem_at710",
        "sample_name": sample_name,
        "result_id": result_id,
        "instrument_serial_no": serial_no,
        "instrument_model": instrument_model or "AT-710",
        "analyst_name": analyst_name,
        "analyzed_at": analyzed_at,
        "method_name": method_name,
        "evaluation_status": "INFO",
        "pdf_filename": file_path.name,
        "sha256_checksum": checksum,
        "parameters": parameters,
        "warnings": warnings,
        "raw_extracted_json": raw_extracted,
        "detected_instrument_type": "AUTO_TITRATOR",
        "detected_instrument_code": extract_machine_from_filename(file_path),
        "pdf_original_filename": file_path.name,
        "raw_text_excerpt": text[:1500],
    }


def _parse_jasco_ftir(text: str, file_path: Path, checksum: str, tpl: Dict[str, Any]) -> Dict[str, Any]:
    warnings: List[str] = []
    date_formats = tpl.get("date_formats", ["%d/%m/%Y %H:%M", "%d/%m/%Y %H:%M:%S"])

    sample_name = _match_field(text, [r"^Sample\s+([^\r\n]+)"])
    instrument_model = _match_field(text, [r"^Model\s+name\s+([^\r\n]+)"])
    serial_no = _match_field(text, [r"^Serial\s+No\.?\s+([^\r\n]+)"])
    analyst_name = _match_field(text, [r"^Creation\s+([^\r\n]+)"])
    if not analyst_name:
        warnings.append("ANALYST_BLANK_ON_REPORT")

    raw_dt = _match_field(text, [r"^Measurement\s+date\s+([0-9]{2}/[0-9]{2}/[0-9]{4}\s+[0-9]{2}:[0-9]{2})"])
    analyzed_at = _parse_iso8601_wib(raw_dt, date_formats)
    method_name = _match_field(text, [r"^Parameter\s+file\s+([^\r\n]+)"])

    eval_raw = _match_field(text, [r"^Evaluation\s+([^\r\n]+)"])
    eval_upper = (eval_raw or "INFO").strip().upper()
    evaluation_status = "PASS" if eval_upper == "PASS" else "FAIL" if eval_upper == "FAIL" else "INFO"

    score_raw = _match_field(text, [r"^Score\s+([0-9.,]+)"])
    threshold_raw = _match_field(text, [r"^Threshold\s+([0-9.,]+)"])
    range_raw = _match_field(text, [r"^Range\s+([^\r\n]+)"])

    parameters: List[Dict[str, Any]] = []
    if score_raw:
        parameters.append(_make_param("Score", _to_float(score_raw), score_raw, None, True))
    if threshold_raw:
        parameters.append(_make_param("Threshold", _to_float(threshold_raw), threshold_raw, None, False))
    if range_raw:
        parameters.append(_make_param("Range", None, range_raw, "cm-1", False))

    ts_compact = (analyzed_at or "")[:19].replace("-", "").replace(":", "").replace("T", "")
    result_id = f"JASCOFTIR-{serial_no or 'SN'}-{ts_compact or checksum[:8].upper()}"

    raw_extracted = {
        "Sample": sample_name,
        "Model name": instrument_model,
        "Serial No.": serial_no,
        "Creation": analyst_name,
        "Measurement date": raw_dt,
        "Parameter file": method_name,
        "Evaluation": eval_raw,
        "Score": score_raw,
        "Threshold": threshold_raw,
        "Range": range_raw,
    }

    return {
        "schema_version": "1.0",
        "template_code": "jasco_ftir",
        "sample_name": sample_name,
        "result_id": result_id,
        "instrument_serial_no": serial_no,
        "instrument_model": instrument_model or "JASCO FT/IR",
        "analyst_name": analyst_name,
        "analyzed_at": analyzed_at,
        "method_name": method_name,
        "evaluation_status": evaluation_status,
        "pdf_filename": file_path.name,
        "sha256_checksum": checksum,
        "parameters": parameters,
        "warnings": warnings,
        "raw_extracted_json": raw_extracted,
        "detected_instrument_type": "FTIR",
        "detected_instrument_code": extract_machine_from_filename(file_path),
        "pdf_original_filename": file_path.name,
        "raw_text_excerpt": text[:1500],
    }


def _parse_jasco_p2000(text: str, file_path: Path, checksum: str, tpl: Dict[str, Any]) -> Dict[str, Any]:
    warnings: List[str] = []
    date_formats = tpl.get("date_formats", ["%d/%m/%Y %H:%M", "%d/%m/%Y %H:%M:%S"])

    sample_name = _match_field(text, [r"^Sample\s+name\s+([^\r\n]+)"])
    instrument_model = _match_field(text, [r"^Model\s+Name\s+(.+?)(?=\s+Workgroup|\s*$)"])
    serial_no = _match_field(text, [r"^Serial\s+No\.?\s+([A-Za-z0-9-]+)"])
    analyst_name = _match_field(text, [r"^Username\s+([^\r\n]+)"])
    if not analyst_name:
        warnings.append("ANALYST_BLANK_ON_REPORT")

    raw_dt = _match_field(text, [r"^Creation\s+Date\s+([0-9]{2}/[0-9]{2}/[0-9]{4}\s+[0-9]{2}:[0-9]{2})"])
    analyzed_at = _parse_iso8601_wib(raw_dt, date_formats)
    method_name = _match_field(text, [r"^Parameter\s+file\s+([^\r\n]+)"])

    conc_raw = _match_field(text, [r"^Concentration\s+([^\r\n]+)"])
    path_raw = _match_field(text, [r"^Path\s+Length\s+([^\r\n]+)"])
    temp_raw = _match_field(text, [r"^Temperature\s+([^\r\n]+)"])

    or_matches = re.findall(r"^\d+\s+(-?[0-9]+\.[0-9]+)\s+[0-9.]+\s+[0-9.]+", text, re.MULTILINE)
    parameters: List[Dict[str, Any]] = []
    if or_matches:
        vals = [float(x) for x in or_matches]
        avg_or = round(sum(vals) / len(vals), 4)
        parameters.append(_make_param("Specific O.R. (Avg)", avg_or, f"{avg_or} deg", "deg", True))
    if conc_raw:
        parameters.append(_make_param("Concentration", _to_float(conc_raw), conc_raw, "w/v%", False))
    if path_raw:
        parameters.append(_make_param("Path Length", _to_float(path_raw), path_raw, "mm", False))
    if temp_raw:
        parameters.append(_make_param("Temperature", _to_float(temp_raw), temp_raw, "C", False))

    doc_id = _match_field(text, [r"^ID\s*=\s*([^\r\n]+)"])
    ts_compact = (analyzed_at or "")[:19].replace("-", "").replace(":", "").replace("T", "")
    result_id = f"JASCOP2000-{serial_no or doc_id or 'SN'}-{ts_compact or checksum[:8].upper()}"

    raw_extracted = {
        "ID": doc_id,
        "Sample name": sample_name,
        "Model Name": instrument_model,
        "Serial No.": serial_no,
        "Username": analyst_name,
        "Creation Date": raw_dt,
        "Parameter file": method_name,
        "Concentration": conc_raw,
        "Path Length": path_raw,
        "Temperature": temp_raw,
        "Specific O.R. replicates": or_matches,
    }

    return {
        "schema_version": "1.0",
        "template_code": "jasco_p2000",
        "sample_name": sample_name,
        "result_id": result_id,
        "instrument_serial_no": serial_no,
        "instrument_model": instrument_model or "P-2000",
        "analyst_name": analyst_name,
        "analyzed_at": analyzed_at,
        "method_name": method_name,
        "evaluation_status": "INFO",
        "pdf_filename": file_path.name,
        "sha256_checksum": checksum,
        "parameters": parameters,
        "warnings": warnings,
        "raw_extracted_json": raw_extracted,
        "detected_instrument_type": "JASCO P-2000",
        "detected_instrument_code": extract_machine_from_filename(file_path),
        "pdf_original_filename": file_path.name,
        "raw_text_excerpt": text[:1500],
    }


def parse_lab_pdf(
    file_path: Path,
    instrument_type: str = "AUTO",
    patterns_path: Optional[Path] = None,
    templates_dir: Optional[Path] = None,
) -> Dict[str, Any]:
    text = extract_text_from_pdf(file_path)
    checksum = compute_sha256(file_path)
    templates = load_templates(templates_dir)
    tpl, template_code = detect_template(text, templates)

    if template_code == "waters_empower" and tpl is not None:
        return _parse_waters_empower(text, file_path, checksum, tpl)
    if template_code == "metrohm_kf" and tpl is not None:
        return _parse_metrohm_kf(text, file_path, checksum, tpl)
    if template_code == "kem_at710" and tpl is not None:
        return _parse_kem_at710(text, file_path, checksum, tpl)
    if template_code == "jasco_ftir" and tpl is not None:
        return _parse_jasco_ftir(text, file_path, checksum, tpl)
    if template_code == "jasco_p2000" and tpl is not None:
        return _parse_jasco_p2000(text, file_path, checksum, tpl)

    # Fallback eksplisit: DILARANG menebak machine_code ("HPLC-03") atau analyst ("Unknown Analyst")
    return {
        "schema_version": "1.0",
        "template_code": "UNKNOWN",
        "sample_name": None,
        "result_id": f"UNRECOGNIZED-{checksum[:12].upper()}",
        "instrument_serial_no": None,
        "instrument_model": None,
        "analyst_name": None,
        "analyzed_at": None,
        "method_name": None,
        "evaluation_status": "INFO",
        "pdf_filename": file_path.name,
        "sha256_checksum": checksum,
        "parameters": [],
        "warnings": ["UNRECOGNIZED_TEMPLATE"],
        "raw_extracted_json": {"raw_text_excerpt": text[:1500]},
        "detected_instrument_type": None,
        "detected_instrument_code": extract_machine_from_filename(file_path) or None,
        "pdf_original_filename": file_path.name,
        "raw_text_excerpt": text[:1500],
    }


if __name__ == "__main__":
    import sys

    if len(sys.argv) < 2:
        print("Usage: python pdf_parser.py <path-to-pdf> [instrument_type]")
        sys.exit(1)
    itype = sys.argv[2] if len(sys.argv) > 2 else "AUTO"
    print(json.dumps(parse_lab_pdf(Path(sys.argv[1]), itype), indent=2, ensure_ascii=False))
