# Prompt AI Agent — Menu Manajemen Pengguna & Ganti Password (Balatif CSV)

Gunakan dokumen ini sebagai spesifikasi lengkap bagi AI Coding Agent untuk menambahkan **menu Ubah Data Pengguna dan Ganti Password** pada aplikasi web **Balatif CSV** (Node.js/TypeScript + SQL Server/JSON DB) dengan tetap mematuhi standar **CPOB / BPOM Computer System Validation (CSV)** dan prinsip **Data Integrity ALCOA+**.

## 1. Ruang Lingkup & Aturan Kepatuhan CSV

1. **Pemisahan Hak Akses (RBAC):**
   - **Ganti Password Sendiri (`Profil & Keamanan`):** Dapat diakses oleh seluruh pengguna aktif (`OPERATOR_QC`, `OPERATOR_LAB`, `OPERATOR_PRODUKSI`, `SUPERVISOR`, `PLANT_MANAGER`).
   - **Ubah Data Pengguna & Reset Password Orang Lain (`Manajemen Pengguna`):** Hanya dapat diakses oleh **Plant Manager / System Admin (Security Level 3)**. Pengguna Level 1 dan Level 2 wajib mendapat respons `403 Forbidden` jika mencoba memanggil endpoint manajemen pengguna.
2. **Dilarang Hapus Permanen (`No Physical Delete`):**
   - Data pengguna **tidak boleh dihapus secara fisik (`DELETE FROM users`)** karena akan merusak keterlacakan (*traceability*) historis pada `qc_samples`, `lab_results`, `production_batches`, dan `audit_trails`. Menonaktifkan pengguna hanya boleh dilakukan dengan mengubah `is_active = FALSE`.
3. **Username Bersifat Immutable:**
   - Kolom `username` tidak boleh diubah setelah akun dibuat agar seluruh catatan `audit_trails` historis tetap konsisten. Yang boleh diubah hanya `full_name`, `role`, `security_level`, dan `is_active`.
4. **Keamanan Kredensial & Privasi Log:**
   - Password wajib disimpan menggunakan *hashing* kuat (`bcrypt` minimal cost 10 atau `argon2id`).
   - **Dilarang keras** mencatat isi `current_password`, `new_password`, maupun `password_hash` ke dalam `audit_trails`, console log, atau respons API.

## 2. Pembaruan Skema Database (`users`)

Perbarui tabel `users` pada `database/schema.sql` (serta JSON DB prototipe jika masih digunakan) dengan kolom berikut:

| Kolom | Tipe Data | Keterangan |
| :--- | :--- | :--- |
| `password_hash` | `VARCHAR(255) NOT NULL` | Hash password utama (bcrypt/argon2id). |
| `pin_salt` | `VARCHAR(64) NULL` | Salt untuk kredensial offline PWA Produksi (opsional jika fitur PWA aktif). |
| `pin_hash_sha256` | `VARCHAR(64) NULL` | Hash `SHA-256(pin_salt + password)` untuk verifikasi login offline di tablet produksi. |
| `must_change_password` | `BOOLEAN DEFAULT FALSE` | Jika `TRUE`, sistem memaksa pengguna mengganti password saat login berikutnya (setelah di-reset admin). |
| `password_changed_at` | `TIMESTAMP NULL` | Waktu terakhir password diganti. |
| `updated_at` | `TIMESTAMP NULL` | Waktu terakhir profil/status pengguna diperbarui. |
| `updated_by` | `VARCHAR(50) NULL` | `username` admin yang terakhir mengubah data pengguna. |

## 3. Spesifikasi Backend API (Node.js / TypeScript)

### A. Endpoint Ganti Password Sendiri (Semua Role Terautentikasi)

* **`POST /api/users/change-password`**
* **Payload:** `{ current_password, new_password, confirm_password }`
* **Validasi Wajib:**
  1. Verifikasi `current_password` cocok dengan `password_hash` di database. Jika salah, tolak dengan `400 Bad Request` (`"Password lama tidak sesuai"`).
  2. Pastikan `new_password === confirm_password` dan `new_password !== current_password`.
  3. Terapkan kebijakan kompleksitas password: **minimal 8 karakter**, wajib mengandung **minimal 1 huruf besar, 1 huruf kecil, 1 angka, dan 1 karakter khusus**.
* **Aksi:**
  - Perbarui `password_hash` (dan `pin_salt` + `pin_hash_sha256` jika akun termasuk operator/supervisor produksi).
  - Set `must_change_password = FALSE` dan `password_changed_at = CURRENT_TIMESTAMP`.
  - Catat ke `audit_trails`: `action = 'USER_PASSWORD_CHANGED'`, `entity_type = 'USER'`, `entity_id = user.username`.

### B. Endpoint Manajemen Pengguna (Khusus Security Level 3)

1. **`GET /api/users`**
   - Mengembalikan daftar seluruh pengguna (kecuali `password_hash`, `pin_salt`, `pin_hash_sha256`), mendukung filter `role` dan `is_active`.
2. **`PUT /api/users/:id`**
   - **Payload:** `{ full_name, role, security_level, is_active, reason_for_change }`
   - **Validasi:** `reason_for_change` **wajib diisi** (minimal 5 karakter) sesuai standar audit trail CSV. Cegah admin menonaktifkan akunnya sendiri (`target.id === currentUser.id && is_active === false`).
   - **Aksi:** Simpan perubahan ke tabel `users` (`updated_at`, `updated_by`), lalu catat nilai lama dan nilai baru (`before` → `after`) beserta `reason_for_change` ke `audit_trails` (`action = 'USER_PROFILE_UPDATED'`).
3. **`POST /api/users/:id/reset-password`**
   - **Payload:** `{ temporary_password, reason_for_change }`
   - **Validasi:** Hanya Level 3, `reason_for_change` wajib diisi, `temporary_password` memenuhi kebijakan kompleksitas minimal.
   - **Aksi:** Update `password_hash` (dan `pin_hash_sha256` jika berlaku), set `must_change_password = TRUE`, `password_changed_at = CURRENT_TIMESTAMP`, lalu catat ke `audit_trails` (`action = 'USER_PASSWORD_RESET'`, sertakan `reason_for_change`).

## 4. Spesifikasi Frontend UI

1. **Menu "Profil & Ganti Password" (Tersedia untuk Semua Pengguna):**
   - Tambahkan menu/tombol di header atau dropdown profil pengguna aktif untuk membuka modal/halaman **Ganti Password**.
   - Tampilkan form: *Password Saat Ini*, *Password Baru* (dengan indikator syarat kompleksitas secara real-time), dan *Konfirmasi Password Baru*.
   - **Force Change Password:** Jika hasil login mengembalikan `must_change_password: true`, kunci akses menu utama dan langsung tampilkan form **Wajib Ganti Password** sebelum pengguna bisa mengakses modul Lab maupun Produksi.
2. **Halaman "Manajemen Pengguna" (Khusus Level 3):**
   - Tampilkan menu navigasi **Manajemen Pengguna** hanya jika `user.security_level >= 3`.
   - Tampilkan tabel berisi: `Username`, `Nama Lengkap`, `Role`, `Level Keamanan`, `Status (Aktif/Nonaktif)`, `Terakhir Ubah Password`, dan tombol aksi **Ubah Data** serta **Reset Password**.
   - Pada modal **Ubah Data Pengguna**: field `Username` tampil *read-only* (disabled), sedangkan `Nama Lengkap`, `Role`, `Level Keamanan`, `Status Aktif`, dan input wajib **`Alasan Perubahan (Reason for Change)`** dapat diisi.
   - Pada modal **Reset Password**: sediakan input *Password Sementara* dan input wajib **`Alasan Reset Password`**, disertai informasi bahwa pengguna wajib mengganti password saat login berikutnya.

## 5. Kriteria Penerimaan & Pengujian Wajib

1. **Uji Ganti Password Mandiri:**
   - Gagal jika password lama salah atau password baru lemah (< 8 karakter / tanpa angka/simbol).
   - Berhasil jika syarat terpenuhi → login ulang dengan password baru berhasil, password lama ditolak, dan `audit_trails` mencatat `USER_PASSWORD_CHANGED` tanpa teks password.
2. **Uji Ubah Data & Reset Password oleh Admin (Level 3):**
   - Mengubah `full_name`, `role`, atau `is_active` tanpa mengisi `reason_for_change` ditolak (`400 Bad Request`).
   - Akun yang diubah menjadi `is_active = false` langsung ditolak saat mencoba login (dan tidak muncul di `/api/production/offline-bundle` jika modul PWA aktif).
   - Setelah admin melakukan `reset-password`, akun target berhasil login dengan password sementara dan otomatis diarahkan ke layar wajib ganti password (`must_change_password = true`).
3. **Uji Otorisasi (RBAC):**
   - Operator (Level 1) dan Supervisor (Level 2) yang memanggil `GET /api/users`, `PUT /api/users/:id`, atau `POST /api/users/:id/reset-password` wajib ditolak dengan status `403 Forbidden`.
