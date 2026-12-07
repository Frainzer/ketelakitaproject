# DOKUMENTASI AKADEMIS PROYEK E-BUSINESS: KETELA KITA

---

## A. Deskripsi Bisnis

### 1. Profil Usaha
- **Nama Brand:** KETELA KITA
- **Slogan:** *"Renyahnya Ketela, Nikmatnya Kebersamaan."*
- **Jenis Usaha:** UMKM Makanan Ringan (Snack Lokal Modern)
- **Produk Utama:** Ketela Mustofa + Ikan Teri (varian Original & Pedas) dan Paket Hemat KETELA KITA (Bundling 3 pcs).

### 2. Latar Belakang Bisnis
Camilan ketela mustofa adalah makanan ringan tradisional yang digemari lintas usia karena rasanya yang gurih manis dan teksturnya yang renyah. Namun, banyak UMKM camilan lokal masih memasarkan produknya secara konvensional (dari mulut ke mulut atau chat manual) sehingga pencatatan pesanan, stok bahan, dan analisis penjualan sering terlewat. **KETELA KITA** hadir dengan inovasi penambahan ikan teri krispi yang gurih, kemasan modern, serta digitalisasi proses bisnis melalui website e-business.

### 3. Tujuan Bisnis
1. Mendigitalisasi alur penjualan UMKM dari pemesanan hingga pembayaran.
2. Memudahkan pelanggan (terutama mahasiswa dan keluarga muda) memesan melalui website dan QR Code pada kemasan/poster.
3. Membantu pemilik usaha memantau stok varian secara akurat dan mencegah kesalahan pencatatan pesanan.
4. Menyediakan laporan penjualan, pengeluaran, dan estimasi laba berbasis data transaksi nyata.

### 4. Target Pasar
- Mahasiswa dan pelajar yang membutuhkan camilan praktis dan terjangkau (di bawah Rp15.000/pcs).
- Pekerja kantoran dan keluarga muda sebagai teman makan atau camilan santai.
- Pembeli kelompok/acara kampus melalui produk **Paket Hemat 3 pcs**.

### 5. Produk dan Keunggulan
| Produk | Harga Awal | Keterangan |
|---|---|---|
| **Ketela Mustofa + Teri** | Rp14.000 / pcs | Varian **Original** dan **Pedas**, stok terpantau real-time. |
| **Paket Hemat KETELA KITA** | Rp40.000 / paket | Isi 3 pcs bebas kombinasi varian Original & Pedas (hemat Rp2.000 dibanding satuan). |

Keunggulan produk: kerenyahan tahan lama, taburan ikan teri melimpah, bumbu karamel lokal tanpa pengawet buatan, dan sistem pemesanan digital terintegrasi.

---

## B. Analisis Penerapan Konsep E-Business

1. **E-Commerce (B2C):** Katalog online fokus pada dua produk inti, fitur keranjang belanja, *guest checkout* agar pelanggan tidak wajib mendaftar, pemilihan metode ambil langsung atau pengiriman, serta penerbitan kode transaksi unik (`KK-YYYYMMDD-XXXX`).
2. **Digital Marketing:** Penggunaan **QR Code akses website** untuk stiker kemasan/poster/banner (mendorong *repeat order*), halaman promo khusus, kode diskon (`KETELABARU`, `HEMAT5RB`), paket bundling, integrasi tautan WhatsApp dan Instagram, serta tag meta SEO dasar.
3. **Customer Relationship Management (CRM):** Penyimpanan data pelanggan (nama, WhatsApp, total transaksi, total belanja), riwayat pembelian per pelanggan, identifikasi pelanggan paling loyal (*Top Buyer*), tombol layanan WhatsApp langsung, serta formulir ulasan pasca-pesanan selesai dengan moderasi admin.
4. **Inventory Management:** Pemantauan stok per varian (*Original* dan *Pedas*), pencatatan riwayat stok masuk/keluar/penyesuaian (`inventory_logs`), peringatan stok menipis otomatis, dan pengurangan stok idempoten (*flag* `stock_deducted` agar stok tidak berkurang dua kali saat pesanan diproses ulang).
5. **Transaction Management:** Pemisahan tegas antara **Status Pembayaran** (*Belum Dibayar, Menunggu Verifikasi, Berhasil, Ditolak, Kedaluwarsa, Dikembalikan*) dengan **Status Pesanan** (*Pesanan Baru, Menunggu Pembayaran, Diproses, Siap Diambil, Selesai, Dibatalkan*). Mendukung Transfer Bank Manual (upload bukti transfer), Bayar Langsung, dan **Simulasi QRIS** yang diberi label jelas sebagai simulasi akademis.
6. **Business Intelligence (BI) Sederhana:** Agregasi data nyata dari database (tidak menggunakan statistik statis palsu) untuk grafik penjualan harian/mingguan/bulanan, varian terlaris (termasuk uraian isi paket bundling), distribusi metode pembayaran, pencatatan pengeluaran operasional, estimasi keuntungan bersih, dan export laporan CSV/Excel.

---

## C. Analisis Sistem & Diagram

### 1. Use Case Diagram
```mermaid
flowchart LR
  Pelanggan(["Pelanggan"])
  Admin(["Admin"])
  Staf(["Staf Operasional"])

  UC1["Lihat Katalog & Promo"]
  UC2["Kelola Keranjang & Checkout"]
  UC3["Upload Bukti Transfer / Simulasi QRIS"]
  UC4["Lacak Pesanan & Kirim Ulasan"]
  UC5["Verifikasi Pembayaran & Ubah Status Order"]
  UC6["Lihat Pelanggan & Moderasi Ulasan"]
  UC7["Kelola Produk, Harga & Bundling"]
  UC8["Kelola Stok, Promo, Biaya & Laporan BI"]
  UC9["Unduh QR Code PNG & Pengaturan Bisnis"]

  Pelanggan --> UC1
  Pelanggan --> UC2
  Pelanggan --> UC3
  Pelanggan --> UC4

  Staf --> UC5
  Staf --> UC6

  Admin --> UC5
  Admin --> UC6
  Admin --> UC7
  Admin --> UC8
  Admin --> UC9
```

### 2. Activity Diagram (Proses Pemesanan hingga Verifikasi)
```mermaid
flowchart TD
  A([Mulai]) --> B[Pelanggan Scan QR / Buka Website]
  B --> C[Pilih Produk atau Paket Hemat & Varian]
  C --> D[Tambah ke Keranjang & Terapkan Kode Promo]
  D --> E[Isi Form Checkout & Pilih Metode Bayar]
  E --> F[Sistem Validasi Harga, Promo & Stok di Backend]
  F --> G[Buat Pesanan + Kurangi Stok 1x Secara Atomik]
  G --> H{Metode Pembayaran?}
  H -- Transfer Bank --> I[Pelanggan Upload Bukti Transfer]
  I --> J[Admin Verifikasi Bukti]
  J -- Ditolak --> I
  J -- Disetujui --> K[Status Bayar: Berhasil & Pesanan: Diproses]
  H -- QRIS Simulasi --> L[Klik Simulasi QRIS Berhasil]
  L --> K
  H -- Bayar Langsung --> M[Admin Proses Pesanan]
  M --> K
  K --> N[Pesanan Siap Diambil / Dikirim]
  N --> O[Pesanan Selesai & Pelanggan Kirim Ulasan]
  O --> P([Selesai])
```

### 3. Data Flow Diagram (DFD) Level 0 (Context Diagram)
```mermaid
flowchart LR
  P[Entitas: Pelanggan] -->|Data Pesanan, Bukti Transfer, Ulasan| S((Sistem E-Business KETELA KITA))
  S -->|Katalog, Kode Transaksi, Status Order, QR Website| P
  A[Entitas: Admin & Staf] -->|Data Produk, Promo, Stok, Verifikasi, Biaya| S
  S -->|Notifikasi, Grafik BI, Laporan CSV, Daftar Order| A
```

### 4. Data Flow Diagram (DFD) Level 1
```mermaid
flowchart TD
  P[Pelanggan] -->|1. Lihat Katalog| P1((1.0 Manajemen Katalog))
  A[Admin] -->|Kelola Produk & Promo| P1
  P1 <--> D1[(DB: products, variants, bundles, promotions)]

  P -->|2. Checkout & Kode Promo| P2((2.0 Proses Pemesanan & Stok))
  P2 -->|Validasi & Potong Stok| D2[(DB: orders, order_items, inventory)]
  P2 -->|Simpan Data Pelanggan| D3[(DB: customers)]

  P -->|3. Upload Bukti / Simulasi| P3((3.0 Verifikasi Pembayaran))
  A -->|Approve / Reject| P3
  P3 <--> D4[(DB: payments, payment_proofs)]

  A -->|4. Olah Data Transaksi & Biaya| P4((4.0 CRM & Business Intelligence))
  D2 --> P4
  D3 --> P4
  D4 --> P4
  P4 -->|Laporan CSV, Grafik & Notifikasi| A
```

### 5. Entity Relationship Diagram (ERD — 17 Tabel)
```mermaid
erDiagram
  users ||--o| customers : "memiliki akun"
  customers ||--o{ orders : "memesan"
  products ||--o{ product_variants : "memiliki varian"
  products ||--o{ product_images : "memiliki gambar"
  products ||--o| bundles : "paket bundling"
  product_variants ||--|| inventory : "memiliki stok"
  product_variants ||--o{ inventory_logs : "riwayat stok"
  orders ||--|{ order_items : "berisi item"
  orders ||--|| payments : "memiliki pembayaran"
  payments ||--o{ payment_proofs : "bukti transfer"
  orders ||--o{ reviews : "diulas"
  orders ||--o{ notifications : "memicu notifikasi"
  users ||--o{ expenses : "mencatat biaya"
```

### 6. Flowchart Pemesanan QR Code
```mermaid
flowchart LR
  Q1[Pelanggan Scan QR di Kemasan / Poster] --> Q2[Browser Membuka URL KETELA KITA]
  Q2 --> Q3[Pilih Produk & Masukkan Keranjang]
  Q3 --> Q4[Checkout & Dapatkan Kode KK-XXXX]
  Q4 --> Q5[Lakukan Pembayaran]
  Q5 --> Q6[Admin Terima Notifikasi & Proses Pesanan]
```

### 7. Struktur Database
Skema lengkap tersedia pada dua file SQL siap pakai:
- [database/schema_sqlite.sql](../database/schema_sqlite.sql) (digunakan aktif oleh aplikasi Node.js lokal)
- [database/schema_mysql.sql](../database/schema_mysql.sql) (referensi migrasi MySQL/XAMPP)

Total tabel: 17 tabel inti (`users`, `customers`, `products`, `product_variants`, `product_images`, `bundles`, `orders`, `order_items`, `payments`, `payment_proofs`, `inventory`, `inventory_logs`, `promotions`, `reviews`, `expenses`, `settings`, `notifications`) ditambah tabel `sessions` untuk keamanan login.