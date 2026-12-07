# Audit Prompt AI Agent — Integritas Data & Penanganan Lab Result Gagal (CPOB / BPOM)

## Peran & Tujuan
Bertindaklah sebagai **Senior Systems Architect & CSV Compliance Auditor (CPOB / ALCOA+ BPOM)**. Lakukan audit menyeluruh terhadap seluruh codebase proyek ini (**SQL Server schema/migrations, Backend API Node.js/TypeScript, Python Agent `watcher_agent.py` & `pdf_parser.py`, dan Frontend UI**) untuk memverifikasi apakah penanganan *lab result* yang gagal, *re-test*, multi-alat, dan arsip PDF sudah berjalan sesuai standar integritas data di bawah ini.

## Aturan Eksekusi (Wajib Dipatuhi)
1. **Mode Read-Only:** Jangan mengubah, menambah, atau menghapus file kode atau skema database apa pun sebelum saya menyetujui daftar perbaikannya.
2. **Berbasis Bukti Nyata:** Setiap hasil pengecekan wajib menyertakan bukti konkret dari codebase (path file, nama tabel/constraint/kolom SQL, route/service backend, fungsi Python, atau komponen UI). Jangan berasumsi jika tidak ditemukan di kode.
3. **Klasifikasi Status:**
   - `✅ Sesuai`: Terimplementasi lengkap dan aman untuk audit BPOM.
   - `⚠️ Parsial`: Sudah ada sebagian, tetapi masih ada celah *edge case* atau risiko integritas data.
   - `❌ Belum Sesuai`: Belum ada implementasi atau melanggar aturan integritas data (mis. ada *hard delete* hasil uji).

## Checklist Audit yang Harus Diverifikasi

### 1. Retensi Hasil Uji Gagal (OOS / Rejected / Re-test) — Kritis BPOM
Pastikan sistem tidak pernah memungkinkan praktik *testing into compliance* (menghapus hasil gagal lalu hanya menyimpan hasil lulus):
- **Anti Hard-Delete di Database & Backend:** Periksa seluruh endpoint, service, dan stored procedure yang menyentuh tabel `lab_results` dan penyimpanan file PDF. Pastikan **tidak ada `DELETE FROM lab_results`** dan **tidak ada penghapusan file PDF asli** (`fs.unlink` / `os.remove`).
- **Status Hasil Uji Gagal:** Verifikasi apakah hasil uji yang ditolak / *Out of Specification (OOS)* tetap tersimpan di `lab_results` dengan status eksplisit (mis. `REJECTED`, `OOS`, atau `SUPERSEDED`).
- **Riwayat Re-test:** Verifikasi apakah pengujian ulang (*re-test*) untuk sampel yang sama disimpan sebagai **baris baru** di `lab_results` (bukan menimpa/*overwrite* baris hasil lama).
- **Jejak Audit (Audit Trail):** Pastikan setiap penolakan (`REJECTED`) atau perubahan status mewajibkan alasan/catatan dan tercatat lengkap di tabel Audit Trail (`user_id`, `timestamp`, nilai lama, nilai baru, alasan).

### 2. Penanganan Status `UNMATCHED` (Gagal Cocok `Sample Name`)
- **Tetap Tersimpan di Database:** Saat PDF valid masuk melalui `POST /api/lab/ingest` namun `sample_name` belum cocok dengan `qc_samples`, pastikan data tetap disimpan di `lab_results` dengan `match_status = 'UNMATCHED'` beserta file PDF aslinya.
- **Peringatan & Rekonsiliasi Terkontrol (FR-04):** Verifikasi apakah data `UNMATCHED` tampil di UI sebagai peringatan/daftar rekonsiliasi, dan pemetaan ulang ke `qc_samples` hanya bisa dilakukan melalui alur terkontrol (mis. Approval Supervisor + tercatat di Audit Trail), bukan edit bebas oleh operator.

### 3. Penanganan Gagal Teknis Ingest (Parser Error / HTTP 4xx / Network Error)
- **File Fisik Tidak Pernah Dihapus (`watcher_agent.py`):** Verifikasi bahwa saat `parse_lab_pdf` error atau server mengembalikan HTTP `4xx`, file PDF **dipindahkan ke folder `failed/`** (`move_file_safe`), bukan dihapus.
- **Mekanisme Retry (`5xx` / Network Error):** Verifikasi bahwa kegagalan jaringan atau HTTP `5xx` masuk ke `retry_queue.json` dan tidak langsung dibuang ke `failed/`.
- **Pencatatan Log Error Ingest:** Cek apakah kegagalan ingest (parser error / rejected 4xx) dicatat secara persisten (minimal file log atau tabel `ingest_error_logs` / Audit Trail) berisi nama file, waktu kejadian, kode mesin, dan pesan error agar dapat diaudit.

### 4. Relasi Database & Constraint (Multi-Alat, Multi-Batch, & Anti-Duplikasi)
- **Tabel `qc_samples`:** Cek apakah `sample_name` **tidak** dikunci `UNIQUE` tunggal jika satu `Sample Name` bisa dipakai beberapa batch (idealnya menggunakan PK internal + `UNIQUE (sample_name, batch_no, test_type)` atau mekanisme pemetaan multi-batch).
- **Tabel `lab_results`:**
  - Pastikan **`sample_name` dan `qc_sample_id` TIDAK dikunci `UNIQUE`** agar 1 sampel QC bisa menerima hasil dari beberapa alat berbeda (mis. `HPLC-03` dan `JASCO P-2000`) sekaligus menerima hasil *re-test*.
  - Pastikan **`sha256_checksum` dikunci `UNIQUE`** agar file PDF yang identik tidak tersimpan ganda jika ter-ingest ulang.
- **Query Pencocokan Multi-Alat di Backend (`POST /api/lab/ingest`):** Verifikasi bahwa query pencarian `qc_samples` menerima status **`IN ('QUEUED', 'ANALYZED')`** (tidak hanya `QUEUED`), sehingga PDF dari instrumen kedua untuk sampel yang sama tetap berstatus `MATCHED`.

### 5. Konsistensi Python Agent (`watcher_agent.py` & `pdf_parser.py`)
- **Sinkronisasi Direktori Master Mesin:** Verifikasi bahwa `watcher_agent.py` membaca folder dari tabel master mesin SQL Server, otomatis membuat `/YYYY/MM/processed` dan `/failed` jika belum ada, dan *reload* otomatis saat master mesin berubah atau bulan berganti.
- **Deteksi Otomatis Template PDF:** Verifikasi bahwa `pdf_parser.py` dapat membedakan template (minimal `HPLC` Waters dan `JASCO P-2000`) serta mengirim `instrument_type`, `sha256_checksum`, dan metadata ekstraksi ke backend.

## Format Laporan Output yang Diminta

### 1. Ringkasan Kepatuhan (Tabel)
Buat tabel dengan kolom: `Area Audit | Status | Risiko BPOM (Kritis/Tinggi/Sedang/Rendah) | Bukti Utama di Codebase | Ringkasan Gap`.

### 2. Rincian Temuan per Bagian (1 s.d. 5)
Untuk setiap poin checklist, tuliskan:
- **Bukti Kode:** Path file, fungsi, tabel/constraint SQL, atau endpoint terkait.
- **Penilaian:** `✅` / `⚠️` / `❌` disertai penjelasan singkat.
- **Dampak Audit BPOM:** Jelaskan risiko jika temuan dibiarkan.

### 3. Daftar Perbaikan Prioritas
Susun rencana perbaikan teknis (SQL Server, Backend, Python Agent, Frontend) terurut dari risiko BPOM paling kritis hingga penyempurnaan minor.

Setelah laporan selesai, **berhenti dan tunggu konfirmasi saya** sebelum melakukan perubahan kode apa pun.
