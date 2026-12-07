# KETELA KITA — Website E-Business & E-Commerce UMKM

Platform e-commerce sekaligus sistem manajemen bisnis sederhana untuk UMKM makanan ringan **KETELA KITA** (*Ketela Mustofa + Ikan Teri*), dibangun sebagai implementasi nyata konsep E-Business untuk tugas mata kuliah E-Business.

## Fitur Utama
- **Toko Online Pelanggan:** Katalog 2 menu utama (*Ketela Mustofa + Teri* varian Original/Pedas & *Paket Hemat KETELA KITA* 3 pcs mix varian), keranjang belanja, guest checkout & akun pelanggan, kode promo, pelacakan status pesanan, upload bukti transfer, simulasi QRIS berlabel akademis, dan ulasan pasca-pesanan selesai.
- **QR Code Ordering System:** Generator QR Code PNG asli (`/api/qr/website.png`) untuk stiker kemasan, poster, dan banner (terpisah dari QR pembayaran).
- **Dashboard Admin & Staf (RBAC):** Ringkasan penjualan real-time (Chart.js), manajemen produk & bundling, manajemen pesanan & verifikasi pembayaran, inventaris atomik anti double-deduction, CRM pelanggan & moderasi ulasan, manajemen promosi, pengeluaran operasional, laporan Business Intelligence, serta export CSV/Excel.
- **Keamanan:** Password hashing `scrypt`, session cookie `HttpOnly`, CSRF token, prepared statements SQLite, validasi harga/stok di backend, sanitasi XSS, serta validasi magic-bytes untuk file upload.

## Teknologi yang Digunakan
- **Backend:** Node.js (v26) + Express.js
- **Database:** SQLite (`node:sqlite` built-in) + skema **Supabase PostgreSQL** (`database/schema_supabase.sql`) & sinkronisasi cloud otomatis + skema referensi MySQL (`database/schema_mysql.sql`)
- **Frontend:** HTML5, Tailwind CSS, Vanilla JavaScript, Chart.js
- **QR Code:** Library `qrcode` (output PNG)

## Cara Menjalankan di Localhost

### Cara Cepat (Windows)
Klik 2x file `jalankan-website.bat` di folder proyek. Script akan otomatis menyiapkan database (tanpa menimpa data yang sudah ada), menjalankan server, dan membuka browser ke `http://localhost:3000`.

### Via Terminal
1. Buka terminal di folder proyek:
   ```bash
   cd "d:\apk grapiti\polder\NANO_PROJRCT"
   ```
2. Install dependensi (jika belum):
   ```bash
   npm install
   ```
3. Inisialisasi database & data contoh (jika belum ada):
   ```bash
   npm run init-db
   ```
   *(Gunakan `node src/initDb.js --reset` jika ingin reset database ke kondisi awal).*
4. Jalankan server:
   ```bash
   npm start
   ```
5. Buka browser:
   - **Toko Pelanggan:** http://localhost:3000
   - **Dashboard Admin:** http://localhost:3000/admin
   - **Halaman Akun:** http://localhost:3000/akun
   - **Halaman Promo:** http://localhost:3000/promo
   - **Lacak Pesanan:** http://localhost:3000/lacak
   - **Cetak QR Code:** http://localhost:3000/qr-cetak

## Kredensial Demo
| Role | Email | Password |
|---|---|---|
| Admin | `admin@ketelakita.id` | `AdminKetela123!` |
| Staf | `staf@ketelakita.id` | `StafKetela123!` |
| Pelanggan | `siti@pelanggan.id` | `Pelanggan123!` |

## Pengujian Otomatis
```bash
npm test
```

## Dokumentasi Lengkap
- [Dokumentasi Akademis & Diagram Sistem](docs/DOKUMENTASI_AKADEMIS.md)
- [Panduan Penggunaan Pelanggan & Admin](docs/PANDUAN_PENGGUNAAN.md)
- [Tabel Pengujian Sistem (Test Cases)](docs/TEST_CASES.md)
