# Ekstensi Browser KETELA KITA (Chrome / Edge Manifest V3)

Ekstensi web untuk membantu pengujian, pemantauan server lokal, pelacakan pesanan cepat, dan debugging halaman frontend **KETELA KITA** (`http://localhost:3000`).

## Fitur Utama
1. **Ringkasan & Stok Live**: Cek status server (`/api/bootstrap`), latensi API, stok varian (*Original* & *Pedas*), serta promo aktif.
2. **Navigasi Cepat**: Akses cepat ke Toko (`/`), Lacak (`/lacak`), Admin (`/admin`), Promo (`/promo`), dan Cetak QR (`/qr-cetak`).
3. **Lacak Pesanan Cepat**: Cek status pesanan & pembayaran langsung dari popup (contoh: `KK-DEMO-001`).
4. **Debug Web**:
   - **Inspektor Tab Aktif**: Lihat route, jumlah item keranjang (`localStorage`), jumlah form, dan gambar di halaman yang sedang terbuka.
   - **Toggle Debug Overlay**: Menampilkan outline layout dan bar status mini langsung di halaman web `localhost:3000`.
   - **Cek Endpoint API** & **Salin Kredensial Demo** untuk mempercepat testing admin/staf/pelanggan.

## Cara Memasang Ekstensi di Browser (Chrome / Microsoft Edge)
1. Jalankan server web KETELA KITA terlebih dahulu (`npm start` atau **F5** di VS Code / Antigravity).
2. Buka **Google Chrome** di alamat `chrome://extensions/` (atau **Microsoft Edge** di `edge://extensions/`).
3. Aktifkan sakelar **Developer mode** (Mode Pengembang) di pojok kanan atas.
4. Klik **Load unpacked** (Muat yang belum dibuka paketnya).
5. Pilih folder:
   `d:\apk grapiti\polder\NANO_PROJRCT\extension`
6. Klik ikon **KETELA KITA** di toolbar browser (pin jika perlu).

## Menjalankan & Debug Otomatis dari IDE
Di VS Code / Antigravity, buka tab **Run and Debug (`Ctrl+Shift+D`)** lalu pilih:
- **`Debug Chrome + Ekstensi KETELA KITA`** (untuk membuka Chrome dengan ekstensi ini termuat), atau
- **`Full-Stack Debug (Server + Chrome)`** (menjalankan `server.js` + Chrome Debugger sekaligus).