# Balatif CSV & Traceability System (BPOM Audit Ready)

Sistem traceability & Computer System Validation (CSV) on-premise untuk PT Balatif (Malang) guna menggantikan logbook kertas manual di Laboratorium QC dan Lantai Produksi.

## Struktur Monorepo

- `database/` — Skema T-SQL Microsoft SQL Server (`migrations/001_init_schema.sql`) dan data awal (`seeds/001_seed_data.sql`)
- `web-app/backend/` — API Node.js + TypeScript strict mode (`mssql` + mode dev `sqlite`, JWT Auth personal, RBAC 3 tingkat, Immutable Audit Trail)
- `web-app/frontend/` — SPA React + TypeScript + TailwindCSS responsif untuk Desktop (Lab/Audit) & Tablet (Lantai Produksi)
- `python-agent/` — Agen parser PDF (`pdf_parser.py`), pemantau folder instrumen (`watcher_agent.py`), sinkronisasi HMI (`hmi_sync_agent.py`), dan uji E2E (`e2e_test.py`)

## Menjalankan di Produksi (Microsoft SQL Server)

1. Jalankan `database/migrations/001_init_schema.sql` dan `database/seeds/001_seed_data.sql` pada Microsoft SQL Server (`sqlcmd` / SSMS).
2. Salin `web-app/backend/.env.example` ke `web-app/backend/.env` dengan `DB_DRIVER=mssql` dan kredensial SQL Server.
3. Build & jalankan backend:
   ```powershell
   cd web-app\backend
   npm install
   npm run build
   npm start
   ```
4. Build atau jalankan frontend (`web-app/frontend`):
   ```powershell
   cd web-app\frontend
   npm install
   npm run build
   ```
5. Jalankan Python Watcher & HMI Sync Agent (`python-agent/`):
   ```powershell
   cd python-agent
   python watcher_agent.py
   python hmi_sync_agent.py
   ```

## Menjalankan Mode Dev Lokal (Tanpa SQL Server Terinstal)

```powershell
# Terminal 1 — Backend (SQLite dev driver otomatis ter-seed)
cd web-app\backend
$env:DB_DRIVER="sqlite"
npm run dev:sqlite

# Terminal 2 — Frontend
cd web-app\frontend
npm run dev
```

## Akun Personal Demo (Password: `Balatif#2026`)

- `budi.qc` — Operator QC Sampling (Security Lv.1, Approval Lv.0)
- `siti.lab` — Analis Lab (Security Lv.1, Approval Lv.0)
- `andi.prod` — Operator Produksi (Security Lv.1, Approval Lv.0)
- `hendro.spv` — Supervisor QC & Validasi (Security Lv.2, Approval Lv.1)
- `ratna.mgr` — Plant Manager / QA Head (Security Lv.3, Approval Lv.2)
- `agus.it` — IT CSV Administrator (Security Lv.3, Approval Lv.0)

## Pengujian Otomatis

- Backend Stage 1–4: `npm run test:stage1`, `test:stage2`, `test:stage3`, `test:stage4` di `web-app/backend/`
- Full End-to-End Stage 5 (QC → PDF HPLC → Watcher → Audit BPOM → HMI Sync → Audit Trail): `python e2e_test.py` di `python-agent/`
