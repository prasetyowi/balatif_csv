# Prompt Implementasi PWA Offline-First — Tablet Produksi Balatif (2 Shift Tanpa Sinyal)

Gunakan dokumen ini sebagai spesifikasi lengkap bagi AI Coding Agent untuk menambahkan fitur **Progressive Web App (PWA) *Offline-First*** pada aplikasi web Balatif CSV yang sudah ada, khusus untuk operasional **tablet lantai produksi** di area tanpa koneksi LAN maupun internet selama 2 shift penuh.

---

## 1. Ruang Lingkup & Aturan Isolasi

1. **Hanya Menambah Lapisan PWA & Offline Sync Produksi:** Dilarang mengubah atau merusak modul Laboratorium (`qc_samples`, `lab_results`, `lab_calibrations`, endpoint `/api/qc/*`, `/api/lab/*`, `/api/audit/*`, maupun `python-agent/pdf_parser.py` & `watcher_agent.py`).
2. **100% Bebas CDN Eksternal:** Pastikan seluruh *stylesheet*, *font*, ikon, dan pustaka JavaScript di-*bundle* lokal dari server *on-premise* agar aplikasi tetap tampil sempurna tanpa akses internet publik.
3. **Integritas Data CSV (ALCOA+):** Setiap transaksi *offline* (termasuk *offline login* ganti shift dan foto layar HMI) wajib membawa `client_uuid`, `created_at_local` (ISO-8601 +07:00), dan *checksum* `SHA-256` foto agar saat disinkronkan ke SQL Server tetap memiliki *audit trail* yang sah untuk BPOM.

---

## 2. Arsitektur 6 Pilar PWA Offline-First

### Pilar 1: Web App Manifest & Instalasi Home Screen
Buat file `manifest.webmanifest` di root *frontend* dan tautkan di `index.html`:
* `name`: `"Balatif CSV — Produksi & Traceability"`
* `short_name`: `"Balatif CSV"`
* `start_url`: `"/produksi"` (atau halaman utama dengan *deep-link* ke tab Produksi)
* `display`: `"standalone"` (tampil penuh seperti aplikasi Android tanpa *address bar* browser)
* `theme_color`: `"#0f172a"`, `background_color`: `"#f4f6f8"`
* Sediakan ikon PNG lokal (`icons/icon-192.png` dan `icons/icon-512.png`) agar bisa dipasang lewat *"Add to Home Screen"*.

### Pilar 2: Service Worker (`sw.js`) — Precaching App Shell
Bangun *Service Worker* (dapat menggunakan Workbox atau implementasi native yang bersih) dengan aturan berikut:
* **Install & Precache:** Otomatis mengunduh dan menyimpan ke *cache* seluruh aset statis aplikasi (HTML, bundle JS/CSS, ikon, *font* lokal) sehingga walaupun browser sebelumnya tertutup total atau operator lupa membuka menu sebelum masuk ruang HMI, ketuk ikon di Home Screen tetap langsung membuka aplikasi dalam < 1 detik.
* **Fetch Strategy:**
  * Aset statis (`script`, `style`, `image`, `font`): **Cache-First**.
  * Navigasi halaman (`request.mode === 'navigate'`): **Network-First dengan Fallback ke App Shell `index.html` di Cache**.
  * Request API (`POST`/`PUT`/`DELETE`): Tidak di-cache oleh Service Worker; ditangani oleh lapisan *IndexedDB Sync Queue* di aplikasi.
* **Versi Cache Otomatis:** Gunakan `CACHE_VERSION` agar saat server lokal diperbarui, tablet otomatis memperbarui *cache* begitu kembali tersambung ke Wi-Fi kantor.

### Pilar 3: Penyimpanan Lokal IndexedDB (Kapasitas 2 Shift Penuh)
Gunakan pustaka ringan **`Dexie.js`** (atau `idb`) dengan pemanggilan **`navigator.storage.persist()`** saat aplikasi dimuat agar Android tidak menghapus data *IndexedDB* secara otomatis.

Buat 4 *object store* di database lokal `BalatifOfflineDB`:

| Nama Store | Primary Key / Index | Isi Data |
| :--- | :--- | :--- |
| `master_machines` | `machine_code` | Daftar mesin produksi (`HMI_FULL`, `HMI_BASIC`, `MANUAL`) dari server. |
| `master_products` | `product_code` | Daftar produk SOP berstatus `APPROVED` (`std_tablet_weight_mg`, `deviation_tolerance_pct`). |
| `offline_users` | `username` | Kredensial operator produksi untuk login *offline* (`full_name`, `role`, `security_level`, `pin_salt`, `pin_hash_sha256`, `expires_at`). **Dilarang menyimpan password plaintext.** |
| `sync_queue` | `client_uuid` (index: `status`, `created_at_local`) | Antrean transaksi *offline*: `queue_type` (`OFFLINE_LOGIN`, `PROD_BATCH`, `DIGITAL_LOGBOOK`), `actor_username`, `payload_json`, `photo_blob`, `photo_sha256`, `status` (`PENDING_SYNC`, `SYNCING`, `SYNCED`, `FAILED`), `retry_count`, `last_error`. |

### Pilar 4: Login Offline & Ganti Shift di Dalam Ruang Produksi
* **Backend Endpoint Baru:** `GET /api/production/offline-bundle` (memerlukan token login valid) mengembalikan:
  1. Daftar `master_machines` area `PRODUKSI`.
  2. Daftar `master_products` dengan `approval_status = 'APPROVED'`.
  3. Daftar `offline_users` (khusus operator & supervisor produksi aktif) berisi `username`, `full_name`, `role`, `pin_salt`, dan `pin_hash_sha256` (masa berlaku 24 jam).
* **Alur Login Offline di Tablet:**
  * Saat tablet *offline* dan Operator Shift 2 menekan **Ganti User / Login**, frontend menghitung `SHA-256(pin_salt + input_pin_atau_password)` menggunakan Web Crypto API (`crypto.subtle.digest`) lalu mencocokkannya dengan `offline_users` di *IndexedDB*.
  * Jika cocok dan belum melewati `expires_at`, sesi lokal aktif atas nama Operator Shift 2, dan aplikasi otomatis memasukkan 1 record `queue_type: 'OFFLINE_LOGIN'` ke `sync_queue` untuk diteruskan ke `sys_audit_trails` saat *sync*.
  * Jika tidak cocok atau *bundle* belum pernah diunduh, tampilkan pesan jelas bahwa tablet harus disambungkan ke Wi-Fi kantor terlebih dahulu.

### Pilar 5: Kamera & Kompresi Foto Layar HMI Otomatis
* Gunakan input kamera browser pada form Digital Logbook & Mass Balance: `<input type="file" accept="image/*" capture="environment">`.
* Buat utilitas **`compressHmiPhoto(file: File)`** menggunakan HTML5 `<canvas>`:
  * Ubah ukuran gambar ke lebar maksimum **`1280px`** (mempertahankan rasio aspek agar angka seperti `40.0 HZ` dan `Time SET: 20 min` tetap tajam terbaca).
  * Konversi ke **`image/jpeg` kualitas `0.75`** (target ukuran akhir **~150–250 KB** per foto).
  * Hitung **`SHA-256`** dari *Blob* hasil kompresi menggunakan `crypto.subtle.digest('SHA-256', arrayBuffer)` sebelum menyimpannya ke `sync_queue` di *IndexedDB*.

### Pilar 6: Mesin Sinkronisasi Bertahap (Batch Auto-Sync & Idempotensi)
* **Pemicu Sync:**
  1. Otomatis saat browser memicu event `window.addEventListener('online', ...)`.
  2. Tombol manual **"Sinkronkan Sekarang"** di bar status.
* **Proses Pengiriman Bertahap:**
  * Ambil item `status = 'PENDING_SYNC'` berurutan berdasarkan `created_at_local` (maksimal **1–5 item per batch** agar tidak membebani koneksi Wi-Fi atau *timeout*).
  * Kirim item `OFFLINE_LOGIN` terlebih dahulu ke `POST /api/production/offline-sync/login-log`, lalu kirim `PROD_BATCH` / `DIGITAL_LOGBOOK` (beserta foto `multipart/form-data` atau Base64 + `client_uuid` + `photo_sha256`) ke `POST /api/production/batches`.
  * **Idempotensi di Backend SQL Server:** Jika `client_uuid` sudah pernah tersimpan di `prod_batches`, kembalikan `200 OK` (*already synced*) tanpa membuat baris duplikat.
  * Ubah status item di *IndexedDB* menjadi `SYNCED` **hanya setelah** server membalas `200 OK` / `201 Created`. Bersihkan `photo_blob` untuk item `SYNCED` yang usianya > 24 jam agar penyimpanan tablet tetap lega.

---

## 3. UI Indikator Status Offline untuk Operator Lapangan

Tambahkan *status bar* ringkas di bagian atas halaman Produksi yang selalu terlihat:
* **Indikator Koneksi & Kesiapan:**
  * Hijau: **`Siap Offline · Online`** (Service Worker aktif + *offline bundle* terunduh + tersambung Wi-Fi lokal).
  * Kuning: **`Mode Offline · Data Disimpan di Tablet`** (sedang di dalam ruang produksi tanpa sinyal).
* **Lencana Antrean Sync:** Menampilkan jumlah item menunggu (mis. **`12 Menunggu Sync`**), *progress bar* saat sinkronisasi berjalan, serta panel daftar antrean lokal (menampilkan status `PENDING_SYNC`, `SYNCED`, atau `FAILED` lengkap dengan tombol **Coba Lagi**).

---

## 4. Prasyarat HTTPS Lokal (On-Premise Tanpa Internet)

Browser tablet (Chrome/Edge) mewajibkan **HTTPS** agar *Service Worker*, kamera, dan `crypto.subtle` aktif. Buat file panduan singkat **`docs/setup-https-lokal-tablet.md`** yang berisi:
1. Cara membuat sertifikat SSL lokal (*Internal CA*) menggunakan `mkcert` untuk alamat lokal pabrik (misalnya `csv.balatif.local` atau IP LAN server).
2. Konfigurasi HTTPS pada server Node.js atau *reverse proxy* lokal (Nginx/IIS).
3. Langkah 1 kali memasang file `rootCA.pem` ke menu *Security → Install Certificate* di tablet Android produksi, lalu mengetuk *"Add to Home Screen"*.

---

## 5. Checklist Verifikasi Akhir (Wajib Lulus)

Lakukan pengujian menyeluruh berikut sebelum menyelesaikan tugas:

1. **Uji Precaching & Cold Start Offline:** Buka Chrome DevTools → tab **Application → Service Workers** (pastikan status *activated*) → centang **Network → Offline** → tutup tab dan buka ulang URL Produksi → halaman harus tetap terbuka penuh tanpa error jaringan.
2. **Uji Login Ganti Shift Offline:** Dalam kondisi DevTools **Offline**, tekan **Ganti User**, login dengan akun operator lain yang ada di `offline_users` → sesi berpindah dan 1 event `OFFLINE_LOGIN` masuk ke `sync_queue`.
3. **Uji Input & Kompresi Foto HMI:** Dalam kondisi **Offline**, input parameter `HMI_BASIC` (`SET HZ: 40.0`, `Time SET: 20`, `RUN Time: 20`) + unggah foto ukuran > 2 MB → pastikan tersimpan di *IndexedDB* dengan ukuran terkompresi `< 300 KB` dan memiliki `photo_sha256` 64 karakter.
4. **Uji Auto-Sync & Anti-Duplikasi:** Matikan mode **Offline** di DevTools → pastikan antrean terkirim bertahap ke SQL Server, status berubah menjadi `SYNCED`, dan jika request dengan `client_uuid` yang sama dikirim ulang, tidak tercipta data ganda di database.
5. **Regression Check Modul Lab:** Jalankan `tsc` tanpa error dan cek `git diff --name-only` untuk memastikan **tidak ada file milik Bagian Laboratorium** yang berubah.
