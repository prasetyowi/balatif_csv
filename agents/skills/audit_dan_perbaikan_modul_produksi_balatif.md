# Prompt Audit & Perbaikan Terisolasi — Modul Produksi & CSV Balatif

Gunakan dokumen ini untuk meminta AI Coding Agent **mengaudit implementasi Bagian Produksi** yang sudah ada di repository terhadap **Analisis Kebutuhan Sistem Bagian Produksi & CSV Balatif**, lalu **memperbaiki hanya bagian yang belum sesuai** tanpa mengganggu sedikit pun modul Laboratorium.

---

## 1. Aturan Isolasi Keras (Blast-Radius Guard — WAJIB DIPATUHI)

> **PERINGATAN KRITIS:** Ruang lingkup pekerjaan ini **HANYA Bagian Produksi**.
> 1. **DILARANG menyentuh, mengubah, atau menghapus** kode, route, UI, maupun skema database milik **Bagian Laboratorium** (`qc_samples`, `lab_results`, `lab_calibrations`, endpoint `/api/qc/*`, `/api/lab/*`, `/api/audit/*`, serta `python-agent/pdf_parser.py` dan `watcher_agent.py`).
> 2. **DILARANG mengedit migrasi lama** (`001_init_schema.sql`, `002_*.sql`) atau melakukan reset/drop tabel yang sudah ada. Setiap penambahan kolom/tabel khusus produksi wajib ditulis dalam **file migrasi SQL Server baru yang idempoten** (misalnya `database/migrations/003_patch_production_csv_pwa.sql` menggunakan `IF COL_LENGTH(...) IS NULL` / `IF OBJECT_ID(...) IS NULL`).
> 3. **DILARANG mengubah kontrak data bersama** (`batch_no`, `mst_users`, `mst_roles`, `sys_audit_trails`) secara *breaking*; hanya boleh menambahkan field opsional yang *backward-compatible*.
> 4. **Wajib Regression Check:** Setelah perbaikan selesai, pastikan seluruh fitur Laboratorium tetap berjalan 100% normal tanpa error *compile* maupun *runtime*.

---

## 2. Daftar Audit Kepatuhan Bagian Produksi (7 Area Wajib Dicek)

Inspeksi seluruh kode di repository (Database SQL Server, Backend Node.js/TypeScript, Frontend Web/PWA, dan `python-agent/hmi_sync_agent.py`) terhadap 7 area berikut:

| No | Area Audit Produksi | Kriteria Wajib Sesuai Analisis Kebutuhan Balatif |
| :--- | :--- | :--- |
| **1** | **Master Produk & SOP Bobot** (`mst_products`) | Menyimpan `std_tablet_weight_mg` (mis. 300 mg / 500 mg), `deviation_tolerance_pct` (mis. `0.10%`), `punch_die_spec`, serta `approval_status`. Hanya SOP berstatus `APPROVED` yang aktif dipakai dalam rumus konversi *reject*. |
| **2** | **Klasifikasi Mesin Produksi** (`mst_machines` area `PRODUKSI`) | Mendukung 3 jenis kontrol mesin produksi: (a) **`HMI_FULL`** (3 mesin cetak tablet ber-HMI dengan *Counter*, *Alarm*, *Audit Control*), (b) **`HMI_BASIC`** (panel pengatur inverter/timer seperti `SET HZ`, `Time SET`, `RUN Time`, `FWD/RET`), dan (c) **`MANUAL`** (*Coating Film* suhu *inlet/outlet* & RPM, FBD, pencampuran, cetak tablet non-HMI). |
| **3** | **Digital Logbook Mesin Manual & HMI Basic** | Form input cepat (ramah tablet, **tanpa *approval* bertingkat**) untuk mencatat `inlet_temp_c`, `outlet_temp_c`, `rpm`, `set_hz`, `time_set_min`, `run_time_min`, dilengkapi **unggah/ambil foto layar HMI** sebagai bukti visual (`hmi_photo_path` + `hmi_photo_sha256`). |
| **4** | **Mass Balance & Aturan Nol Selisih** (`prod_batches`) | Menghitung otomatis: `target_tablets = ROUND((raw_material_kg * 1000000) / std_tablet_weight_mg)`, `reject_tablets_calc = ROUND((reject_weight_g * 1000) / std_tablet_weight_mg)`, dan `variance_tablets = target_tablets - (good_tablets + reject_tablets_calc)`. Jika `variance_tablets == 0` → 1 tingkat *approval* (Supervisor); jika `variance_tablets != 0` → 2 tingkat *approval* (Supervisor wajib isi `investigation_note` + tautan `Alarm History` → Plant Manager). |
| **5** | **Cross-Check 3 Arah Log HMI & Impor USB** (`prod_hmi_logs`) | Menampilkan perbandingan otomatis: (1) `COUNTER` (*Tablet Counter* & *Production Rate* HMI vs. output manual), (2) `ALARM_HISTORY` berkorelasi dengan `reject_weight_g`, dan (3) `AUDIT_CONTROL` (pembongkaran *punch & die*) sebagai bukti *Line Clearance* ganti obat. Wajib menyediakan fitur **Upload File Export USB HMI (`CSV`/`TXT`)** di web sebagai alternatif selain `hmi_sync_agent.py` (karena ruang HMI tidak memiliki LAN/internet). |
| **6** | **Mode PWA *Offline-First* untuk Tablet Produksi (2 Shift)** | Aplikasi web dapat dipasang (*Add to Home Screen*) dan dibuka meski tanpa sinyal di dalam ruang produksi: (a) *Service Worker* *precache* menu produksi tanpa ketergantungan CDN luar, (b) *IndexedDB* menyimpan Master Mesin, Master Produk, *salted hash* login *offline* untuk ganti shift, dan antrean `PENDING_SYNC` dengan `client_uuid` (idempotensi), (c) kompresi foto layar HMI otomatis di browser (~150–250 KB, maks lebar 1280px, JPEG 75%) + `navigator.storage.persist()`, (d) sinkronisasi bertahap (1–5 transaksi per batch) saat kembali ke Wi-Fi lokal. |
| **7** | **Audit Trail & Keterhubungan Batch** (`sys_audit_trails`) | Setiap aksi produksi (`DIGITAL_LOGBOOK`, `RECORD_MASS_BALANCE`, `HMI_USB_IMPORT`, `HMI_SYNC`, `OFFLINE_LOGIN`, `APPROVE`, `REJECT`) tercatat permanen (*immutable*) dengan akun personel individu, dan `batch_no` konsisten dengan format batch agar tetap terbaca lintas modul. |

---

## 3. Tambahan Skema SQL Server (Jika Belum Ada di Database)

Buat file migrasi idempoten baru **`database/migrations/003_patch_production_csv_pwa.sql`** hanya untuk kolom/tabel produksi yang belum ada:

1. Pada **`prod_batches`**: pastikan tersedia kolom `client_uuid NVARCHAR(64) NULL` (dengan *unique filtered index* untuk mencegah duplikasi saat *sync* PWA *offline*), `set_hz DECIMAL(6,2) NULL`, `time_set_min INT NULL`, `run_time_min INT NULL`, `hmi_photo_path NVARCHAR(255) NULL`, `hmi_photo_sha256 NVARCHAR(64) NULL`, `line_clearance_verified BIT DEFAULT 0`, `investigation_note NVARCHAR(MAX) NULL`, `linked_hmi_alarm_id BIGINT NULL`.
2. Pada **`mst_machines`**: pastikan `control_mode` menerima nilai `HMI_FULL`, `HMI_BASIC`, dan `MANUAL` tanpa merusak data instrumen area `LAB`.
3. Pada **`prod_hmi_logs`**: pastikan tersedia `source_type NVARCHAR(20) DEFAULT 'AGENT'` (`AGENT` | `USB_UPLOAD`) dan `source_file_sha256 NVARCHAR(64) NULL` untuk bukti integritas file ekspor USB HMI.

---

## 4. Instruksi Eksekusi 3 Langkah untuk AI Agent

Jalankan ketiga langkah ini secara berurutan:

### Langkah 1 — Audit & Laporan Celah (Tanpa Mengubah Kode Dulu)
1. Inspeksi file migrasi SQL Server, modul backend `production` & `approvals`, frontend halaman Produksi + konfigurasi PWA, serta `python-agent/hmi_sync_agent.py`.
2. Sajikan **Tabel Laporan Audit** berisi status masing-masing dari **7 Area Audit** di atas (`SESUAI` / `PARSIAL` / `BELUM ADA`) beserta daftar file spesifik yang perlu diperbaiki.

### Langkah 2 — Perbaikan Terisolasi Hanya pada Modul Produksi
Perbaiki seluruh item yang berstatus `PARSIAL` atau `BELUM ADA` dengan batasan ketat:
* **Database:** Tambahkan `003_patch_production_csv_pwa.sql` (idempoten).
* **Backend (khusus modul Produksi & Offline Sync):**
  * Pastikan endpoint `POST /api/production/batches` mendukung idempotensi via `client_uuid`, menerima parameter mesin manual + HMI basic (`set_hz`, `time_set_min`, `run_time_min`) + unggahan foto layar HMI (hitung SHA-256), serta menerapkan aturan *approval* 1 tingkat (`variance == 0`) vs. 2 tingkat (`variance != 0`).
  * Tambahkan endpoint `POST /api/production/hmi-import-usb` untuk mengunggah dan mem-*parse* file CSV/TXT ekspor USB dari panel HMI (disertai perhitungan SHA-256).
  * Tambahkan endpoint `GET /api/production/offline-bundle` untuk menyuplai paket data *offline* tablet (Master Mesin Produksi, Master Produk `APPROVED`, dan *salted hash* kredensial operator produksi).
* **Frontend (khusus halaman Produksi & PWA):**
  * Lengkapi form Digital Logbook (adaptif sesuai `control_mode` mesin yang dipilih: `MANUAL` / `HMI_BASIC` / `HMI_FULL`), kalkulator Mass Balance *real-time*, panel *Cross-Check* 3 arah HMI + tombol upload USB CSV, serta dukungan PWA *Offline-First* (*Service Worker*, *IndexedDB*, kompresi foto otomatis, *offline login* ganti shift, dan *batch auto-sync*).
* **Python Agent:** Pastikan `hmi_sync_agent.py` mendukung mode baca file CSV ekspor HMI maupun `--simulate` tanpa mengubah `pdf_parser.py` atau `watcher_agent.py`.

### Langkah 3 — Pengujian Produksi & Regression Check Bagian Lab
1. **Verifikasi Produksi:**
   * Uji Mass Balance `variance == 0` (1 tingkat *approval*) dan `variance != 0` (wajib catatan investigasi + 2 tingkat *approval*).
   * Uji input Digital Logbook `HMI_BASIC` (`SET HZ: 40.0`, `Time SET: 20`, `RUN Time`) + unggah foto layar HMI dan cek *checksum* SHA-256 tersimpan.
   * Uji impor file CSV log HMI (`COUNTER`, `ALARM_HISTORY`, `AUDIT_CONTROL`).
   * Uji simulasi *offline* di browser (DevTools → Network → Offline): simpan transaksi + foto ke *IndexedDB*, kembali Online → pastikan tersinkronisasi tanpa duplikasi (`client_uuid`).
2. **Regression Check Bagian Lab (Wajib Lulus):**
   * Jalankan *build* TypeScript (`tsc`) tanpa error.
   * Verifikasi `git diff --name-only` untuk memastikan **tidak ada satu pun file milik Bagian Laboratorium** (`qc`, `lab`, `audit` lab, `pdf_parser.py`, `watcher_agent.py`) yang termodifikasi secara tidak sengaja, dan pastikan endpoint Lab (`/api/qc/samples`, `/api/lab/ingest`, `/api/audit/search`) tetap merespons normal.
