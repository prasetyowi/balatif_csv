# Prompt AI Agent — Input Instrumen QC Labs Dinamis (Master Mesin + Bukti File/Foto), Approval Bertingkat & Generate Report LIMS

Gunakan dokumen ini sebagai spesifikasi lengkap bagi AI Coding Agent untuk menambahkan **form input hasil uji yang tersinkronisasi dengan Master Mesin** (melalui menu **Antrean QC Labs** yang sudah ada, tanpa membuat menu sidebar baru), **alur approval bertingkat QC Labs**, serta **fitur Generate Report LIMS** pada aplikasi **Balatif CSV** tanpa mengganggu modul Produksi.

## 1. Ruang Lingkup & Aturan Isolasi

1. **Fokus Khusus Modul QC Labs:** Perubahan hanya berlaku pada modul `instruments`, `qc_samples`, `lab_results`, `lab_result_parameters`, `Approval Inbox`, dan fitur *Generate Report LIMS* (`/api/qc/*`, `/api/lab/*`, `/api/approvals/*`, `/api/reports/lims/*`).
2. **Dilarang Mengganggu Modul Produksi:** Jangan mengubah tabel `production_batches`, `hmi_logs`, endpoint `/api/production/*`, maupun fitur PWA Offline Produksi.
3. **Kepatuhan Data Integrity (ALCOA+ / BPOM):**
   - Setiap input manual untuk instrumen *standalone* / USB / mesin baru **wajib disertai minimal 1 file bukti asli** (`.csv`, `.txt`, `.pdf`, atau foto layar/struk `.jpg`/`.png`).
   - File bukti wajib dihitung *checksum* **`SHA-256`** oleh backend dan disimpan secara *read-only* (tidak bisa ditimpa/dihapus).
   - Data hasil uji **tidak berstatus final** sebelum melewati **Approval Bertingkat QC Labs** (`Supervisor` → `Plant Manager`).

## 2. Sinkronisasi Master Mesin & Form Pemilih Mesin di Antrean QC Labs

1. **Masuk Melalui Antrean QC Labs (Tanpa Menu Sidebar Baru):**
   - Pada setiap baris sampel berstatus `QUEUED` di halaman **Antrean QC Labs**, tambahkan tombol aksi **`+ Input Hasil Alat`** sehingga `Sample Name`, nama produk, dan nomor batch otomatis terikat tanpa perlu diketik ulang.
   - Tambahkan tab filter status di atas tabel Antrean QC Labs: `Semua` | `Menunggu Uji` | `Perlu Revisi` | `Menunggu Approval` | `Approved`.
2. **Pemilih Mesin Dinamis dari Master Mesin (`instruments`):**
   - Saat **`+ Input Hasil Alat`** diklik, tampilkan layar pemilihan mesin yang daftarnya **diambil secara dinamis dari tabel `instruments`** (khusus `area = 'LAB'` yang aktif dan mode input manual/hybrid), bukan di-*hardcode*.
   - Begitu analis mengklik satu mesin, form **hanya menampilkan field milik mesin tersebut** agar ringkas dan tidak membingungkan.

### A. Profil Form Khusus (4 Unit yang Sudah Teridentifikasi)

| Instrumen | Field Wajib di Form (Sesuai Tampilan Layar) | Lampiran Bukti Wajib (`evidence_file`) |
| :--- | :--- | :--- |
| **pH Meter (`SevenCompact pH`)** | `Sample Name` (otomatis), `Nilai pH` (mis. `6.59`), `Suhu (°C)` (mis. `25.8`), `Mode Suhu` (`ATC`/`MTC`), `Buffer Kalibrasi` (`2.00, 4.01, 7.00, 10.00`), `Kode Metode` (`M0173`), `Sensor` (`PureProISM`), `Operator di Alat`, `Waktu Uji`. | File ekspor USB **atau** foto layar LCD alat. |
| **TOC Meter (`450TOC`)** | `Sample Name` (otomatis), `Nilai TOC (ppbC)` (mis. `24`), `Conductivity (µS/cm)` (mis. `1.17`), `Jam Operasi / Hours` (mis. `4383`), `Waktu Uji`. | **Wajib file `.csv` dari flashdisk** (atau foto layar jika kondisi darurat dengan alasan wajib). |
| **Timbangan `OHAUS`** | `Sample Name` (otomatis), `Berat Pengukuran` (desimal), `Satuan` (`g` / `mg`), `Mode Timbang` (`Net`/`Gross`/`Tare`), `Waktu Uji`. | File ekspor USB/RS-232 (jika ada) **atau** foto layar/struk timbangan. |
| **Alat Conductivity** | `Sample Name` (otomatis), `Nilai Conductivity` (desimal), `Satuan` (`µS/cm` / `mS/cm`), `Suhu (°C)`, `Waktu Uji`. | File ekspor alat (jika ada) **atau** foto layar alat. |

### B. Mode Standar `qc_labs` + Kolom Keterangan (Fallback Otomatis untuk Master Mesin Baru)

Apabila pengguna menambahkan **Master Mesin Baru** di halaman Master Mesin (misalnya `Viscometer`, `Dissolution Tester`, atau `Turbidity Meter`) yang belum memiliki profil form khusus di kode:
- QC Labs **tetap langsung dapat menggunakannya tanpa perubahan kode maupun skema database**.
- Form otomatis memakai **struktur standar tabel `qc_labs` / `lab_results`**:
  1. `Sample Name` (terikat otomatis dari antrean)
  2. `Mesin / Instrumen` (otomatis dari pilihan Master Mesin)
  3. `Nilai / Hasil Utama` (teks/angka hasil akhir) & `Satuan` (opsional)
  4. `Status Evaluasi` (`PASS` / `FAIL` / `INFO`)
  5. `Waktu Uji`
  6. **`Keterangan / Detail Perhitungan` (`calculation_notes`)** — kolom teks multi-baris untuk mencatat rumus, pembacaan parsial, atau detail perhitungan spesifik mesin baru tersebut agar seluruh catatan teknis tetap terekam.
  7. `Lampiran File Bukti` (`.csv` / `.pdf` / foto layar wajib dengan `SHA-256`).

### Aturan Validasi Form & Penyimpanan Database
- **Tombol Submit Terkunci Tanpa Bukti:** Backend wajib menolak request `POST /api/lab/manual-results` (`400 Bad Request`) apabila `evidence_file` tidak dilampirkan.
- **Pembaruan Skema `instruments` & `lab_results`:**
  - Tambahkan `input_profile_code VARCHAR(50) NULL` pada `instruments` (isi `PH_SEVENCOMPACT`, `TOC_450`, `OHAUS_SCALE`, `CONDUCTIVITY`, atau `STANDARD_NOTES` sebagai default untuk mesin baru).
  - Tambahkan `calculation_notes NVARCHAR(MAX) NULL`, `input_mode VARCHAR(30)`, `evidence_filename VARCHAR(255)`, `evidence_sha256 VARCHAR(64)`, dan `approval_status VARCHAR(30)` pada `lab_results`.
  - Simpan parameter spesifik (jika ada) ke `lab_result_parameters`, sedangkan mesin berprofil `STANDARD_NOTES` menyimpan hasil utama + `calculation_notes` secara utuh.

## 3. Alur Approval Bertingkat QC Labs (`Multi-Level Approval Workflow`)

Seluruh inputan dari 4 instrumen maupun Master Mesin Baru berprofil `STANDARD_NOTES` **wajib masuk ke alur approval QC Labs** melalui menu **`Approval Inbox`**:

1. **Tahap 0 — Submit oleh Analis Lab (`security_level = 1`, `approval_level = 0`):**
   - Analis menginput nilai (dan `calculation_notes` jika ada) + mengunggah file bukti `.csv`/foto → status menjadi **`PENDING_SUPERVISOR`**.
   - Tercatat di `audit_trails` dengan aksi `LAB_RESULT_SUBMITTED` + `evidence_sha256`.
2. **Tahap 1 — Verifikasi Supervisor QC Lab (`approval_level = 1`):**
   - Supervisor membuka item di **`Approval Inbox`**, melihat nilai inputan serta **`Keterangan / Detail Perhitungan`** berdampingan dengan **preview/unduhan file bukti (`.csv` atau foto layar)** untuk memastikan data cocok 100%.
   - **Aksi Approve L1:** status berubah menjadi **`PENDING_MANAGER`**; tercatat di `audit_trails` (`LAB_RESULT_APPROVED_L1`).
   - **Aksi Reject / Minta Revisi:** wajib mengisi **`rejection_reason`** (minimal 5 karakter). Status berubah menjadi **`REVISION_REQUIRED`** sehingga baris sampel muncul di atas Antrean QC Labs dengan banner alasan penolakan agar analis dapat memperbaiki inputan.
3. **Tahap 2 — Persetujuan Akhir Plant Manager (`approval_level = 2`):**
   - Plant Manager memberikan persetujuan akhir → status menjadi **`APPROVED`**, data terkunci (*read-only* permanen), dan tercatat di `audit_trails` (`LAB_RESULT_APPROVED_FINAL`).
4. **Enforce RBAC di Backend:** Endpoint `/api/approvals/:id/approve` dan `/api/approvals/:id/reject` wajib memvalidasi `approval_level` di middleware backend (`403 Forbidden` jika wewenang tidak sesuai).

## 4. Fitur Generate Report LIMS (`FR-07`)

Tambahkan fitur penerbitan laporan resmi LIMS di menu **Pencarian Audit / Daftar Hasil Lab**:

1. **Endpoint & Format Output:** `GET /api/reports/lims/:batchOrSampleId?format=pdf|xlsx` (mendukung cetak per batch/sampel maupun rekap periode).
2. **Isi Wajib Report LIMS:**
   - Identitas Sampel & QC Hulu (`Sample Name`, Nama Obat, No. Batch, Shift, Operator QC, Waktu Pengambilan).
   - Tabel Hasil Pengujian Terkonsolidasi lintas seluruh instrumen terkait (termasuk hasil dari mesin baru berprofil `STANDARD_NOTES` dengan menampilkan kolom **`Keterangan / Detail Perhitungan`** apabila tidak memakai parameter terstruktur).
   - Referensi Integritas Bukti (nama file lampiran + potongan `SHA-256`).
   - Blok Tanda Tangan Digital / Jejak Approval (`Submitted By`, `Verified By Supervisor`, `Approved By Plant Manager` + timestamp) dan Footer Audit (`Document No.`, `Generated By`, `Generated At`).
3. **Aturan Status Approval pada Report:**
   - Seluruh hasil uji berstatus **`APPROVED`** → tercetak resmi sebagai **`FINAL / APPROVED`**.
   - Masih ada item berstatus `PENDING_SUPERVISOR`, `PENDING_MANAGER`, atau `REVISION_REQUIRED` → pratinjau wajib membawa watermark **`DRAFT — BELUM DISETUJUI (TIDAK UNTUK RILIS BPOM)`**.

## 5. Kriteria Penerimaan & Pengujian Wajib

1. **Uji Tambah Master Mesin Baru:** Tambahkan 1 mesin baru di Master Mesin (mis. `Viscometer`) tanpa mengubah kode → tombol `+ Input Hasil Alat` di Antrean QC Labs otomatis menampilkan `Viscometer` dan membuka Form Standar + kolom `Keterangan / Detail Perhitungan`.
2. **Validasi Bukti Wajib:** Mengirim form mesin mana pun tanpa melampirkan file `.csv`/foto/PDF wajib ditolak backend (`400 Bad Request`).
3. **Alur Approval Berjenjang:** Submit → `PENDING_SUPERVISOR` → Reject wajib alasan (`REVISION_REQUIRED`) → Approve L1 (`PENDING_MANAGER`) → Approve L2 (`APPROVED` & *read-only*).
4. **Validasi Watermark Report LIMS:** Sebelum `APPROVED` tampil watermark `DRAFT — BELUM DISETUJUI`; setelah `APPROVED` tercetak resmi lengkap dengan `calculation_notes` dan jejak tanda tangan digital.