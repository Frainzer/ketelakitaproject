# Dokumentasi Perubahan Proyek — KETELA KITA

Dokumen ini merangkum seluruh perubahan, pembangunan ulang file pendukung, penambahan fitur CRUD penuh pada Mode Admin, pembaruan tampilan **iOS Liquid Glass**, serta hasil pengujian otomatis pada proyek **KETELA KITA**.

---

## 1. Ringkasan Pemulihan & Pembangunan Ulang File

Pada folder hasil unduhan (`nanoprojectfix2-20261206T172329Z-1-001`), beberapa file JS, CSS, gambar, dan modul backend hilang dari *working tree* serta objek `.git/objects` kosong, dan remote GitHub `Fadil-Ghaznawi/Kemtemlakimta.git` tidak dapat diakses publik (`404 / Repository not found`). Seluruh modul yang hilang telah dibangun ulang mengikuti kontrak kode yang sudah ada (`server.js`, `initDb.js`, `index.html`, `admin.html`, `akun.html`, `promo.html`, `e2e.test.js`):

| Kategori | File | Status | Keterangan |
|---|---|---|---|
| Middleware | `src/middleware/auth.js` | Dibangun ulang | Session cookie `HttpOnly`, RBAC (`admin`, `staff`, `customer`), proteksi CSRF `X-CSRF-Token` |
| Service | `src/services/orderService.js` | Dibangun ulang | Katalog, varian, bundling, validasi promo, checkout atomik, anti double-deduction stok, keunggulan produk |
| Service | `src/services/reportService.js` | Dibangun ulang | Laporan BI (harian/mingguan/bulanan), filter simulasi, export CSV (UTF-8 BOM `;`) |
| Service | `src/services/xlsxBuilder.js` | Dibangun ulang | Generator Excel `.xlsx` murni (DEFLATE ZIP + border + format Rupiah + rumus `SUM` + sheet Ringkasan Keuangan) |
| Routes | `src/routes/authRoutes.js` | Dibangun ulang | Register, login, logout, cek sesi `/api/auth/me` |
| Routes | `src/routes/publicRoutes.js` | Dibangun ulang + Fitur baru | Bootstrap toko, produk, keunggulan dinamis, testimoni terpilih, checkout, upload bukti bayar, ulasan, akun |
| Routes | `src/routes/adminRoutes.js` | Dibangun ulang + Fitur baru | Seluruh endpoint admin + CRUD penuh Keunggulan Produk, Ulasan, dan Produk/Varian |
| Frontend JS | `public/js/common.js` | Dibangun ulang + Fitur baru | Util `KK.*`, tema terang/gelap, branding dinamis, keranjang, dan pelacak kursor efek *iOS Liquid Glass* |
| Frontend JS | `public/js/home.js` | Dibangun ulang + Fitur baru | Beranda dinamis (katalog, bundling, keunggulan produk dari DB, ulasan terpilih, keranjang & pembayaran) |
| Frontend JS | `public/js/akun.js` | Dibangun ulang | Login/daftar pelanggan, notifikasi, riwayat transaksi, upload bukti bayar, kirim ulasan |
| Frontend JS | `public/js/admin.js` | Dibangun ulang + Fitur baru | Dashboard 13 tab termasuk CRUD penuh Keunggulan Produk, Ulasan, dan Produk/Varian |
| Stylesheet | `public/css/theme.css` | Dibangun ulang + Fitur baru | Tema terang & gelap espresso sesuai desain asli pemilik + tombol interaktif *iOS Liquid Glass* |
| Aset Gambar | `public/images/*` | Ditambahkan / Disinkronkan | Placeholder `ketela-original.jpg`, `ketela-pedas.jpg`, `paket-hemat.jpg`, serta rename `qris.jpg` → `qris-ketela-kita.jpg` |

---

## 2. Perubahan Database & Migrasi Aman

File yang diubah:
- `database/schema_sqlite.sql`
- `src/initDb.js`

Perubahan utama:
1. **Tabel Baru `product_advantages`**:
   Menyimpan daftar poin pada bagian **03 — Standar Kualitas (Keunggulan Produk Kami)** dengan kolom: `id`, `badge`, `title`, `description`, `sort_order`, `is_active`, `created_at`, `updated_at`.
2. **Seeding Default Sekali Jalan (`advantages_seeded`)**:
   Menyisipkan 4 keunggulan awal (*Renyah Tahan Lama*, *Ikan Teri Melimpah*, *Bumbu Karamel Autentik*, *Harga Ramah Pelanggan*) serta metadata seksi (`advantages_kicker`, `advantages_title`, `advantages_subtitle`) ke tabel `settings` tanpa menimpa data toko yang sudah ada (`KEMTELA KIMTA`).
3. **Migrasi Tabel `reviews`**:
   Mengubah kolom `order_id` dan `customer_id` menjadi *nullable* (dengan `ON DELETE SET NULL`) secara otomatis saat inisialisasi database sehingga admin dapat menambahkan ulasan pelanggan secara manual tanpa harus terikat ke nomor order tertentu, sambil tetap mempertahankan seluruh ulasan yang sudah ada.

---

## 3. Penambahan Fitur CRUD Penuh di Mode Admin

File yang diubah:
- `public/admin.html`
- `public/js/admin.js`
- `public/index.html`
- `public/js/home.js`
- `src/routes/adminRoutes.js`
- `src/routes/publicRoutes.js`

### A. CRUD Penuh Keunggulan Produk (`03 — Standar Kualitas`)
- Ditambahkan tab baru **Keunggulan Produk** (`data-tab="advantages"`) pada sidebar `public/admin.html`.
- Admin/Staf dapat:
  - Mengedit judul seksi (*Kicker*, *Judul Utama*, *Subjudul*).
  - **Menambah** poin keunggulan baru (kategori/label kanan, judul, deskripsi, urutan tampil, status aktif).
  - **Mengedit** poin keunggulan yang sudah ada.
  - **Menghapus** poin keunggulan secara permanen.
- Bagian `#keunggulan` pada `public/index.html` kini terhubung dinamis ke `/api/bootstrap` melalui `renderAdvantages()` di `public/js/home.js`.

### B. CRUD Penuh Ulasan Pelanggan & Kurasi Beranda (`05 — Ulasan Terverifikasi`)
- Tab **Ulasan** di Mode Admin kini mendukung:
  - **Create**: Tambah ulasan baru secara manual (nama pelanggan, pilih produk, rating 1–5, komentar, status disetujui & tampil di beranda).
  - **Read & Filter**: Filter cepat (*Semua*, *Tampil di Beranda*, *Ulasan Bagus 4–5★*, *Menunggu Moderasi*).
  - **Update**: Edit penuh isi ulasan + tombol 1-klik **Tampilkan di Beranda / Sembunyikan**.
  - **Delete**: Hapus ulasan permanen.
- Beranda (`/api/bootstrap` → `testimonials`) hanya menampilkan ulasan berstatus `is_approved = 1` dan `is_featured = 1`, diurutkan dari rating tertinggi agar ulasan terbaik pelanggan tampil rapi di bagian **Kata Pelanggan**.

### C. CRUD Penuh Produk, Varian & Bundling (Khusus Mode Admin)
- Tab **Produk & Bundling** (`data-admin-only="1"`) mendukung:
  - **Create**: Tambah produk satuan (beserta varian & stok awal) maupun paket bundling (jumlah pcs & produk sumber varian).
  - **Update**: Edit nama, deskripsi, harga, jumlah item paket, status aktif, dan unggulan.
  - **Varian CRUD**: Tambah varian baru, ubah nama varian, dan hapus varian per produk.
  - **Foto Produk**: Unggah foto utama baru dan hapus foto produk secara aman (file upload di `public/uploads/products/` ikut dibersihkan tanpa menghapus gambar statis di `public/images/`).
  - **Delete**: Hapus permanen jika produk belum memiliki riwayat transaksi, atau otomatis *soft-disable* jika sudah pernah dipesan agar data laporan tetap utuh.

---

## 4. Daftar Endpoint API Baru & Utama

| Method | Endpoint | Hak Akses | Fungsi |
|---|---|---|---|
| `GET` | `/api/advantages` | Publik | Mengambil daftar keunggulan produk aktif & metadata seksi |
| `GET` | `/api/admin/advantages` | Admin & Staf | Melihat semua poin keunggulan (aktif & nonaktif) |
| `POST` | `/api/admin/advantages` | Admin & Staf | Menambah poin keunggulan produk baru |
| `PATCH` | `/api/admin/advantages/:id` | Admin & Staf | Mengedit poin keunggulan produk |
| `DELETE` | `/api/admin/advantages/:id` | Admin & Staf | Menghapus poin keunggulan produk |
| `PUT` | `/api/admin/advantages-meta` | Admin & Staf | Mengubah kicker, judul, dan subjudul seksi keunggulan |
| `GET` | `/api/admin/reviews` | Admin & Staf | Melihat seluruh ulasan & daftar produk |
| `POST` | `/api/admin/reviews` | Admin & Staf | Menambah ulasan pelanggan baru dari Mode Admin |
| `PATCH` | `/api/admin/reviews/:id` | Admin & Staf | Mengedit nama, produk, rating, komentar, dan status beranda |
| `PATCH` | `/api/admin/reviews/:id/moderate` | Admin & Staf | Moderasi cepat (`is_approved`, `is_featured`) |
| `DELETE` | `/api/admin/reviews/:id` | Admin & Staf | Menghapus ulasan secara permanen |
| `POST/PATCH/DELETE` | `/api/admin/products` & `/:id` | Khusus Admin | CRUD penuh produk & paket bundling |
| `POST/PATCH/DELETE` | `/api/admin/products/:id/variants` | Khusus Admin | CRUD penuh varian produk |

*(Seluruh endpoint mutasi admin dilindungi session cookie `HttpOnly`, RBAC, dan header `X-CSRF-Token`.)*

---

## 5. Pembaruan CSS: Desain Asli Pemilik + Tombol Interaktif iOS Liquid Glass

File yang diubah:
- `public/css/theme.css`
- `public/js/common.js`

Rincian visual yang diterapkan:
- **Palet Warna & Tipografi Asli**: Menggunakan font *Fraunces* (display heading) & *Plus Jakarta Sans* (UI/body), warna terang hangat (`#FFFDF7`, `#F6F2EA`, `#FEF6E4`, `#5C3317`, `#EA580C`, `#F5B82E`) serta tema gelap espresso (`#130C08` / `#1A110B`) yang konsisten dengan tampilan beranda pada screenshot asli.
- **Efek Tombol iOS Liquid Glass saat Hover**:
  - **Transparan Frosted / Refractive Glass**: `backdrop-filter: blur(22px) saturate(220%)` dengan latar semi-transparan dan kilau kaca atas (`::after` top refractive rim).
  - **Efek Timbul (3D Spring Lift)**: Saat kursor diarahkan ke tombol (`.kk-btn-primary`, `.kk-btn-brown`, `.kk-btn-glass`, `.kk-floating-wa`, `.adm-tab`, dan tombol aksi lainnya), tombol terangkat halus (`translateY(-3px) scale(1.025)`) dengan kurva pegas `cubic-bezier(0.22, 1, 0.36, 1)` dan bayangan berlapis (*ambient + rim glow*).
  - **Specular Spotlight Mengikuti Kursor**: Listener `pointermove` ringan di `common.js` memperbarui variabel `--mx` dan `--my` sehingga pantulan cahaya kaca (`::before` radial gradient) bergerak mengikuti arah kursor secara real-time.
  - **Proteksi Kontras QRIS Dark Mode**: Gambar dengan `alt*="QRIS"` tetap diberi latar putih agar mudah dipindai pada mode gelap.
  - **Aksesibilitas**: Mendukung `@media (prefers-reduced-motion: reduce)`.

---

## 6. Verifikasi & Pengujian Otomatis

File yang diperbarui:
- `tests/e2e.test.js` (ditambahkan **TC-18** untuk CRUD Keunggulan Produk dan **TC-19** untuk CRUD Ulasan Pelanggan + CRUD Varian Produk).

Perintah pengujian:
```powershell
cd nanoprojectfix2
npm test
```
Hasil: **14/14 test suites (TC-01 s.d. TC-19) lulus tanpa error.**
