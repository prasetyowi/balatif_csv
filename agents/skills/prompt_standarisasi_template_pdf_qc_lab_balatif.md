# Prompt Standarisasi Multi-Template PDF & Skema Database QC Lab — Balatif CSV

Gunakan dokumen ini sebagai spesifikasi lengkap bagi AI Coding Agent untuk melakukan **refaktor dan standarisasi modul ingestion PDF QC Lab** agar mendukung berbagai merek dan format laporan instrumen laboratorium (Waters Empower, Metrohm, KEM, JASCO, serta mesin baru di masa depan) tanpa mengubah software bawaan alat dan tanpa membongkar ulang struktur database setiap kali ada tambahan instrumen baru.

## 1. Ruang Lingkup & Aturan Isolasi

1. **Fokus Khusus Modul QC Lab & Database Ingestion:** Perubahan hanya boleh menyentuh:
   - `python-agent/pdf_parser.py`, `python-agent/watcher_agent.py`, dan direktori baru `python-agent/templates/`.
   - Skema database (`database/schema.sql` dan skrip migrasi untuk `instruments`, `lab_results`, `lab_result_parameters`).
   - Backend endpoint `/api/qc/*`, `/api/lab/*`, serta tampilan UI QC Lab (khususnya **Exception / Quarantine Review**).
2. **Dilarang Mengganggu Modul Produksi:** Jangan mengubah tabel `production_batches`, `hmi_logs`, endpoint `/api/production/*`, maupun fitur PWA Offline Produksi.
3. **Kepatuhan Data Integrity (ALCOA+ / CPOB):**
   - **Dilarang Menebak Nilai Default Palsu:** Hapus seluruh fallback hardcoded seperti `"HPLC-03"` atau `"Unknown Analyst"`. Jika suatu field tidak tercetak pada PDF atau template tidak dikenali, sistem harus menandai statusnya secara eksplisit (`UNRECOGNIZED_TEMPLATE` atau `NEEDS_REVIEW`), bukan mengisi data fiktif.
   - **Auditability & Immutability:** Setiap file PDF yang masuk wajib dihitung `sha256_checksum`-nya dan diarsipkan tanpa modifikasi.

## 2. Arsitektur 4 Lapisan Standarisasi

### Lapisan 1: Canonical Data Contract (Standar Output Wajib Semua Mesin)

Setiap adapter/template parser wajib menghasilkan **satu struktur JSON standar** berikut sebelum dikirim ke API atau disimpan ke SQL Server:

```json
{
  "schema_version": "1.0",
  "template_code": "metrohm_kf",
  "sample_name": "6001.8",
  "result_id": "METROHM-001000645998-20261127202516",
  "instrument_serial_no": "001000645998",
  "instrument_model": "Eco KF Titrator",
  "analyst_name": null,
  "analyzed_at": "2026-11-27T20:25:16+07:00",
  "method_name": "KFT_Ipol",
  "evaluation_status": "INFO",
  "pdf_filename": "MetrohmEcoKFTitratorReport.pdf",
  "sha256_checksum": "<64-char-hex>",
  "parameters": [
    {
      "param_name": "Water",
      "value_num": 5.24,
      "value_text": "5.24 %",
      "unit": "%",
      "is_primary": true
    },
    {
      "param_name": "Sample size",
      "value_num": 0.1408,
      "value_text": "0.1408 g",
      "unit": "g",
      "is_primary": false
    }
  ],
  "warnings": ["ANALYST_BLANK_ON_REPORT"],
  "raw_extracted_json": {}
}
```

Aturan kontrak data:
- `analyzed_at` wajib dikonversi ke format **ISO-8601** (`YYYY-MM-DDTHH:MM:SS+07:00`) atau `null` jika tidak ada pada PDF.
- `parameters` menampung seluruh hasil uji spesifik instrumen agar tidak memerlukan kolom tabel SQL khusus per merek alat.
- `raw_extracted_json` menyimpan seluruh pasangan label-nilai asli dari PDF sebagai jejak audit lengkap.

### Lapisan 2: Declarative Template Registry (`python-agent/templates/`)

Pisahkan aturan ekstraksi dari kode inti parser dengan membuat direktori `python-agent/templates/` yang berisi satu file konfigurasi YAML/JSON per tipe laporan instrumen.

Setiap file template wajib memiliki komponen:
- `template_code` & `brand_model`
- `signature`: daftar kata kunci atau pola regex wajib pada halaman 1 untuk proses `detect_template()`.
- `extraction_mode`: salah satu dari `key_value_colon`, `dotted_leader`, `positional_columns`, atau `mixed_plugin`.
- `field_rules`: pemetaan label asli PDF ke field Canonical (`sample_name`, `instrument_serial_no`, `analyst_name`, `analyzed_at`, `method_name`, `evaluation_status`).
- `parameter_rules`: daftar metrik yang diekstrak ke array `parameters` beserta unit dan penanda `is_primary`.
- `date_formats`: daftar format tanggal bawaan alat (mis. `%Y-%m-%d %H:%M:%S`, `%d/%m/%Y %H:%M`, `%m/%d/%Y %H:%M`).

#### Spesifikasi 5 Template Awal yang Wajib Didukung

| `template_code` | Instrumen / Referensi PDF | Pola Tata Letak & Kunci Ekstraksi | Catatan Teknis Khusus |
| :--- | :--- | :--- | :--- |
| `waters_empower` | Waters Empower HPLC (`MYG_PK_TIFESTAN_261126.pdf`) | Pemisah `:`. Field: `Sample Name:`, `Acquired By:`, `Date Acquired:` (`DD/MM/YYYY HH:MM:SS WIB`), `Vial:`, `Injection #:`, `Injection Volume:`, `Run Time:`. | Simpan `Vial`, `Injection #`, `Injection Volume`, `Run Time` ke `parameters` dan `raw_extracted_json`. |
| `metrohm_kf` | Metrohm Eco KF Titrator (`MetrohmEcoKFTitratorReport.pdf`) | Pemisah titik-titik (*dotted leader* `........`). Field: `Instrument name`, `Serial number`, `User name`, `Method`, `Determination time` (`YYYY-MM-DD HH:MM:SS`), `ID1` → `sample_name`, `Sample size`, `R1 = Water`. | Jika `User name` kosong di PDF, isi `analyst_name: null` dan tambahkan warning `ANALYST_BLANK_ON_REPORT`. |
| `kem_at710` | KEM AT-710 Auto Titrator (`TitrationResultTraining.pdf`) | Pemisah `:`. Field: `Model / Serial No.`, `Operator`, `Date & Time` (`MM/DD/YYYY HH:MM`), `Method filename`, `Sample No.`, `Sample name`, `CO1 [%]`. | **Wajib tangani PUA Unicode:** font PDF AT-710 menyandikan angka dan titik di `Sample name` sebagai karakter Private Use Area (`\ue071`–`\ue094`). Tambahkan *PUA-to-ASCII glyph mapping* (atau fallback render `pypdfium2`/OCR) agar terbaca bersih, mis. `ALY_TRAINING_PK_A-500112407050-0500(05.12.25) _301126`. |
| `jasco_ftir` | JASCO FT/IR (`FTIRAsamMefenamatReport.pdf`) | Kolom spasi **tanpa titik dua** untuk `Sample`, `Creation`, `Review`, `Approval`, serta `:` untuk `Model name`, `Serial No.`, `Measurement date` (`DD/MM/YYYY HH:MM`), `Score`, `Evaluation`. | Gunakan ekstraksi berbasis posisi/baris kolom untuk menangkap nilai `Sample` dan `Creation` (`QC Farma`). |
| `jasco_p2000` | JASCO P-2000 Polarimeter (`JASCOP2000LAKTOSAReport.pdf`) | Campuran `=` (`ID = ...`) dan kolom spasi tanpa `:` (`Instrument Name`, `Model Name`, `Serial No.`, `Creation Date`, `Sample name`, `Username`, `Creation`). | Tangkap `Sample name` yang dipisahkan spasi tanpa `:`, serta `Serial No.` (`B226361232`). |

### Lapisan 3: Generalisasi Skema Database (SQL Server & JSON DB)

Perbarui `database/schema.sql` dan struktur penyimpanan backend agar mendukung seluruh instrumen tanpa `ALTER TABLE` berulang:

1. **Update Tabel `instruments`:**
   - Tambahkan `serial_number VARCHAR(80) UNIQUE` (diindeks).
   - Tambahkan `pdf_template_code VARCHAR(50)` untuk mengikat aset alat ke template-nya.
   - Pencocokan alat saat ingestion wajib mencari berdasarkan `serial_number` terlebih dahulu, bukan menebak kode instrumen.
2. **Generalisasi Tabel `lab_results`:**
   - Pertahankan kolom inti seragam (`id`, `sample_name`, `result_id`, `instrument_code`, `analyst_name`, `analyzed_at`, `pdf_filename`, `sha256_checksum`, `match_status`, `ingested_at`).
   - Ubah `instrument_code`, `analyst_name`, dan `analyzed_at` agar aman menangani kondisi parsial dari alat (*nullable* hanya saat status `UNRECOGNIZED_TEMPLATE` atau `NEEDS_REVIEW`).
   - Pertahankan kolom lama HPLC (`vial_no`, `injection_no`, `injection_volume`, `run_time_min`) sebagai *nullable* demi kompatibilitas mundur.
   - Tambahkan:
     - `template_code VARCHAR(50) NOT NULL`
     - `method_name VARCHAR(150)`
     - `evaluation_status VARCHAR(20) DEFAULT 'INFO'` (`PASS`, `FAIL`, `INFO`)
     - `raw_extracted_json NVARCHAR(MAX)` dengan constraint `CHECK (ISJSON(raw_extracted_json) = 1)`
   - Perluas nilai `match_status`: `'MATCHED'`, `'UNMATCHED'`, `'UNRECOGNIZED_TEMPLATE'`, `'NEEDS_REVIEW'`.
3. **Tabel Baru `lab_result_parameters`:**
   - `id VARCHAR(36) PRIMARY KEY`
   - `lab_result_id VARCHAR(36) NOT NULL` (FK ke `lab_results.id`)
   - `param_name VARCHAR(100) NOT NULL`
   - `param_value_num NUMERIC(18,6) NULL`
   - `param_value_text VARCHAR(255) NOT NULL`
   - `unit VARCHAR(30) NULL`
   - `is_primary BOOLEAN DEFAULT FALSE`

### Lapisan 4: Quarantine Queue & SOP Penambahan Template Baru

1. **Penanganan Template Tidak Dikenal (`UNRECOGNIZED_TEMPLATE`):**
   - Jika `detect_template()` tidak menemukan kecocokan dengan semua file di `python-agent/templates/`, `watcher_agent.py` tetap menghitung `sha256_checksum`, memindahkan/menyimpan arsip PDF, dan mengirim payload berstatus `UNRECOGNIZED_TEMPLATE` ke backend.
   - Tambahkan filter/tab **Quarantine & Exception Review** pada halaman QC Lab UI agar Supervisor dapat melihat daftar PDF yang belum dikenali template-nya, meninjau preview/nama file, dan melakukan penautan manual ke `sample_name` (wajib tercatat di `audit_trails`).
2. **Alur Penambahan Mesin Baru di Masa Depan:**
   - Daftarkan `serial_number` dan `pdf_template_code` di master `instruments`.
   - Tambahkan file konfigurasi baru di `python-agent/templates/<nama_alat>.yaml` berisi `signature`, `field_rules`, `parameter_rules`, dan `date_formats`.
   - Tidak perlu mengubah skema database SQL Server maupun kode frontend.

## 3. Kriteria Penerimaan & Pengujian Wajib

Sebelum menyatakan implementasi selesai, AI Agent wajib menjalankan pengujian otomatis dan membuktikan seluruh poin berikut lulus:

1. **Uji Parsing 5 File PDF Nyata:**
   - `MYG_PK_TIFESTAN_261126.pdf` → `template_code: "waters_empower"`, `sample_name` & parameter HPLC terekstrak akurat.
   - `MetrohmEcoKFTitratorReport.pdf` → `template_code: "metrohm_kf"`, `sample_name: "6001.8"`, `instrument_serial_no: "001000645998"`, `Water: 5.24 %`, `Sample size: 0.1408 g`, `analyzed_at: "2026-11-27T20:25:16+07:00"`.
   - `TitrationResultTraining.pdf` → `template_code: "kem_at710"`, `sample_name: "ALY_TRAINING_PK_A-500112407050-0500(05.12.25) _301126"` (bebas karakter Unicode PUA `\ue0xx`), `analyst_name: "ALIYAH"`, `CO1 [%]: 99.26610`.
   - `FTIRAsamMefenamatReport.pdf` → `template_code: "jasco_ftir"`, `sample_name: "BAKU RS ASAM MEFENAMAT B0321131"`, `instrument_serial_no: "A014962111"`, `Score: 0.974`, `evaluation_status: "PASS"`.
   - `JASCOP2000LAKTOSAReport.pdf` → `template_code: "jasco_p2000"`, `sample_name: "0010148281 (11.06.26)"`, `instrument_serial_no: "B226361232"`, `analyst_name: "QC Balatif"`.
2. **Uji PDF Tak Dikenal:**
   - Masukkan 1 file PDF dengan format acak yang belum terdaftar → parser wajib mengembalikan `template_code: "UNKNOWN"` dan backend menyimpannya sebagai `UNRECOGNIZED_TEMPLATE` tanpa pernah menghasilkan `"HPLC-03"` atau `"Unknown Analyst"`.
3. **Uji Isolasi:**
   - Seluruh endpoint Produksi dan skrip PWA Produksi tidak mengalami perubahan maupun regresi.
