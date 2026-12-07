"""
Balatif CSV — Sinkronisasi & Pembuatan Direktori Otomatis dari Tabel Master Mesin (SQL Server)

Berjalan terus-menerus (polling daemon) untuk memantau tabel master mesin di Microsoft SQL Server.
Setiap kali ada mesin baru, perubahan path direktori, folder terhapus, atau pergantian bulan/tahun,
skrip otomatis membuat folder dasar beserta /YYYY/MM/processed dan /failed tanpa menghapus arsip lama.
"""

from __future__ import annotations

import argparse
import os
import time
from datetime import datetime
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import pyodbc

try:
    from dotenv import load_dotenv
except ImportError:
    load_dotenv = None


def parse_year_month(value: str) -> Tuple[str, str]:
    cleaned = value.strip().replace("-", "/")
    parts = cleaned.split("/")
    if len(parts) != 2 or not (parts[0].isdigit() and parts[1].isdigit()):
        raise ValueError(f"Format --ym tidak valid: '{value}'. Gunakan YYYY/MM, mis. 2026/12")
    year = parts[0].zfill(4)
    month = parts[1].zfill(2)
    if not (1 <= int(month) <= 12):
        raise ValueError(f"Bulan tidak valid pada --ym: '{value}'")
    return year, month


def current_year_month() -> Tuple[str, str]:
    now = datetime.now()
    return now.strftime("%Y"), now.strftime("%m")


def get_sql_connection() -> pyodbc.Connection:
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
        # Windows Authentication (Trusted Connection)
        built = (
            f"DRIVER={{{driver}}};"
            f"SERVER={server};"
            f"DATABASE={database};"
            "Trusted_Connection=yes;"
            "TrustServerCertificate=yes;"
        )
    return pyodbc.connect(built, timeout=10)


def fetch_machine_directories(
    table_name: str,
    code_col: str,
    dir_col: str,
    active_col: Optional[str] = None,
) -> Dict[str, str]:
    """Mengambil mapping {machine_code: watch_folder_path} dari tabel master mesin."""
    where_clauses = [f"[{dir_col}] IS NOT NULL", f"LTRIM(RTRIM([{dir_col}])) <> ''"]
    if active_col:
        where_clauses.append(f"[{active_col}] = 1")

    query = (
        f"SELECT [{code_col}], [{dir_col}] "
        f"FROM [{table_name}] "
        f"WHERE {' AND '.join(where_clauses)} "
        f"ORDER BY [{code_col}]"
    )

    with get_sql_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(query)
        rows = cursor.fetchall()
        return {str(r[0]).strip(): str(r[1]).strip() for r in rows}


def build_target_paths(
    base_dir: Path,
    base_only: bool,
    ym: Tuple[str, str],
    full_year: bool,
) -> List[Path]:
    if base_only:
        return [base_dir]

    year, month = ym
    months = [f"{m:02d}" for m in range(1, 13)] if full_year else [month]
    paths: List[Path] = []
    for m in months:
        active_dir = base_dir / year / m
        paths.extend([active_dir, active_dir / "processed", active_dir / "failed"])
    return paths


def sync_directories(
    machines: Dict[str, str],
    base_only: bool = False,
    ym: Optional[Tuple[str, str]] = None,
    full_year: bool = False,
    dry_run: bool = False,
) -> Tuple[int, int]:
    target_ym = ym if ym is not None else current_year_month()

    created_count = 0
    error_count = 0

    for machine_code, raw_dir in machines.items():
        base_dir = Path(raw_dir)
        target_paths = build_target_paths(base_dir, base_only, target_ym, full_year)

        for folder in target_paths:
            try:
                if folder.exists():
                    continue
                if dry_run:
                    print(f"[DRY-RUN] ({machine_code}) Akan membuat: {folder}")
                else:
                    folder.mkdir(parents=True, exist_ok=True)
                    print(f"[CREATED] ({machine_code}) {folder}")
                created_count += 1
            except OSError as exc:
                print(f"[ERROR] ({machine_code}) Gagal membuat {folder}: {exc}")
                error_count += 1

    return created_count, error_count


def log_master_changes(prev: Dict[str, str], curr: Dict[str, str]) -> None:
    """Mencatat perubahan data master mesin (penambahan atau perubahan path direktori)."""
    for code, new_dir in curr.items():
        if code not in prev:
            print(f"[MASTER ADDED] {code} -> {new_dir}")
        elif prev[code] != new_dir:
            print(f"[MASTER UPDATED] {code}: '{prev[code]}' -> '{new_dir}'")
    for code in prev:
        if code not in curr:
            print(f"[MASTER REMOVED/INACTIVE] {code} (folder lama tetap dipertahankan untuk arsip)")


def run_sync_cycle(
    table_name: str,
    code_col: str,
    dir_col: str,
    active_col: Optional[str],
    base_only: bool,
    fixed_ym: Optional[Tuple[str, str]],
    full_year: bool,
    dry_run: bool,
    prev_machines: Optional[Dict[str, str]],
    prev_ym: Optional[Tuple[str, str]],
) -> Tuple[Dict[str, str], Tuple[str, str]]:
    active_ym = fixed_ym if fixed_ym is not None else current_year_month()
    machines = fetch_machine_directories(
        table_name=table_name,
        code_col=code_col,
        dir_col=dir_col,
        active_col=active_col,
    )

    if prev_machines is None:
        print(
            f"[STARTED] Ditemukan {len(machines)} mesin aktif di '{table_name}' "
            f"(periode {active_ym[0]}/{active_ym[1]})."
        )
    else:
        if machines != prev_machines:
            log_master_changes(prev_machines, machines)
        if prev_ym is not None and active_ym != prev_ym:
            print(f"[MONTH ROLLOVER] Periode berganti ke {active_ym[0]}/{active_ym[1]}")

    created, errors = sync_directories(
        machines=machines,
        base_only=base_only,
        ym=active_ym,
        full_year=full_year,
        dry_run=dry_run,
    )
    if created > 0 or errors > 0 or prev_machines is None:
        ts = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        print(
            f"[{ts}] Sinkronisasi selesai: folder baru={'simulasi ' if dry_run else ''}{created}, "
            f"gagal={errors}"
        )

    return machines, active_ym


def main() -> None:
    if load_dotenv is not None:
        env_file = Path(__file__).resolve().parent / ".env"
        if env_file.exists():
            load_dotenv(dotenv_path=env_file)
        else:
            load_dotenv()

    parser = argparse.ArgumentParser(
        description="Daemon sinkronisasi & pembuatan direktori otomatis dari tabel master mesin."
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
        help="Nama kolom path direktori",
    )
    parser.add_argument(
        "--active-col",
        default=os.getenv("MACHINE_ACTIVE_COL", "is_active"),
        help="Nama kolom status aktif (isi '' jika tabel tidak punya kolom is_active)",
    )
    parser.add_argument(
        "--interval",
        type=float,
        default=float(os.getenv("SYNC_INTERVAL_SEC", "10")),
        help="Interval pengecekan database dalam detik (default: 10)",
    )
    parser.add_argument("--ym", help="Override tahun/bulan format YYYY/MM (default: bulan berjalan)")
    parser.add_argument("--full-year", action="store_true", help="Buat folder bulan 01 s.d. 12 sekaligus untuk tahun target")
    parser.add_argument("--base-only", action="store_true", help="Hanya buat direktori dasar tanpa /YYYY/MM/processed/failed")
    parser.add_argument("--dry-run", action="store_true", help="Simulasi tanpa membuat folder di disk")
    parser.add_argument("--once", action="store_true", help="Jalankan sekali lalu keluar")
    args = parser.parse_args()

    fixed_ym = parse_year_month(args.ym) if args.ym else None
    active_col = args.active_col.strip() or None

    if args.once:
        run_sync_cycle(
            table_name=args.table,
            code_col=args.code_col,
            dir_col=args.dir_col,
            active_col=active_col,
            base_only=args.base_only,
            fixed_ym=fixed_ym,
            full_year=args.full_year,
            dry_run=args.dry_run,
            prev_machines=None,
            prev_ym=None,
        )
        return

    print(
        f"[DAEMON ACTIVE] Memantau tabel '{args.table}' setiap {args.interval:g} detik. "
        "Tekan Ctrl+C untuk berhenti."
    )
    prev_machines: Optional[Dict[str, str]] = None
    prev_ym: Optional[Tuple[str, str]] = None

    try:
        while True:
            try:
                prev_machines, prev_ym = run_sync_cycle(
                    table_name=args.table,
                    code_col=args.code_col,
                    dir_col=args.dir_col,
                    active_col=active_col,
                    base_only=args.base_only,
                    fixed_ym=fixed_ym,
                    full_year=args.full_year,
                    dry_run=args.dry_run,
                    prev_machines=prev_machines,
                    prev_ym=prev_ym,
                )
            except pyodbc.Error as exc:
                ts = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
                print(f"[{ts}] [DB ERROR] Koneksi/query SQL Server gagal, akan dicoba lagi: {exc}")
            except Exception as exc:
                ts = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
                print(f"[{ts}] [ERROR] Gagal sinkronisasi, akan dicoba lagi: {exc}")

            time.sleep(args.interval)
    except KeyboardInterrupt:
        print("\n[STOPPED] Daemon sinkronisasi direktori dihentikan.")


if __name__ == "__main__":
    main()