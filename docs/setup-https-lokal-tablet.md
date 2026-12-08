# Panduan Setup HTTPS Lokal & Instalasi PWA untuk Tablet Lantai Produksi

Browser modern (Chrome Android) **mewajibkan HTTPS (Secure Context)** agar Service Worker (`sw.js`), IndexedDB persisten, dan Web Camera (`getUserMedia`) berjalan penuh saat tablet lantai produksi terputus dari internet.

---

## 1. Membuat Certificate Authority (CA) Internal dengan `mkcert`

Jalankan perintah berikut di **server/PC admin** (Windows PowerShell / Linux):

```powershell
# Install mkcert (Windows via winget atau Chocolatey)
winget install FiloSottile.mkcert

# Buat & daftarkan rootCA lokal sekali saja
mkcert -install

# Terbitkan sertifikat HTTPS untuk IP LAN / domain internal pabrik
mkcert balatif-csv.local localhost 127.0.0.1 192.168.10.50
```

Hasilnya berupa 2 file:
- `balatif-csv.local+3.pem` (sertifikat server)
- `balatif-csv.local+3-key.pem` (private key)

Lokasi Root CA untuk tablet Android dapat dilihat dengan:
```powershell
mkcert -CAROOT
# File yang dibagikan ke tablet: rootCA.pem
```

---

## 2. Konfigurasi Reverse Proxy HTTPS (Nginx / IIS / Node)

### Opsi A: Nginx (Direkomendasikan)

```nginx
server {
    listen 443 ssl;
    server_name balatif-csv.local 192.168.10.50;

    ssl_certificate     C:/certs/balatif-csv.local+3.pem;
    ssl_certificate_key C:/certs/balatif-csv.local+3-key.pem;

    location / {
        proxy_pass http://127.0.0.1:4000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto https;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }
}
```

### Opsi B: IIS Reverse Proxy (Windows Server)
1. Konversi `.pem` ke `.pfx` menggunakan `openssl pkcs12 -export -out balatif.pfx -inkey balatif-csv.local+3-key.pem -in balatif-csv.local+3.pem`.
2. Import `balatif.pfx` di **IIS Manager -> Server Certificates**.
3. Tambahkan binding `https` port `443` pada site lalu arahkan Application Request Routing (ARR) ke `http://127.0.0.1:4000`.

### Opsi C: Node.js HTTPS Wrapper
Jika tidak memakai Nginx/IIS, bungkus Express app dengan `https.createServer({ key, cert }, app).listen(443)`.

---

## 3. Instalasi Sertifikat & PWA di Tablet Android (Cukup 1 Kali Per Tablet)

1. Salin file `rootCA.pem` (ubah ekstensi menjadi `rootCA.crt` jika diminta Android) ke tablet melalui kabel USB atau jaringan lokal.
2. Buka **Settings (Pengaturan) -> Security / Keamanan -> Encryption & credentials -> Install a certificate -> CA certificate**.
3. Pilih **Install anyway**, lalu pilih file `rootCA.crt`.
4. Buka Google Chrome di tablet, akses `https://192.168.10.50/produksi` (atau `https://balatif-csv.local/produksi`). Pastikan ikon gembok HTTPS hijau/valid tanpa peringatan *Not Secure*.
5. **Login online minimal 1x** di tablet agar `offline-bundle` (daftar mesin, produk, & kredensial shift offline) serta App Shell tersimpan di `BalatifOfflineDB` dan Cache Storage.
6. Tekan menu Chrome (`⋮`) -> **Add to Home screen / Instal aplikasi** -> konfirmasi.
7. Uji **Mode Pesawat / Wi-Fi Mati**: tutup Chrome, buka ikon **Balatif CSV** dari Home Screen, verifikasi status bar kuning `Mode Offline · Data Disimpan di Tablet` muncul dan pencatatan tetap berjalan.
