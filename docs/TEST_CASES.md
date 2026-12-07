# TABEL PENGUJIAN SISTEM (TEST CASES) — KETELA KITA

Dokumen ini merangkum skenario pengujian otomatis pada `tests/e2e.test.js` (`npm test`).

| Kode | Skenario Pengujian | Aktor / Endpoint | Hasil yang Diharapkan |
|---|---|---|---|
| **TC-01** | Autentikasi & Kontrol Akses Berbasis Role (RBAC) | Guest, Customer, Staf, Admin | Akses tanpa login ditolak `401`, customer ditolak `403`, staf hanya boleh akses operasional (`200`) dan diblokir dari endpoint khusus admin (`403`). |
| **TC-02** | Proteksi CSRF pada Mutasi Admin | Admin (`PUT /api/admin/settings`) | Request mutasi tanpa `X-CSRF-Token` ditolak dengan status `403`. |
| **TC-03** | Tambah Produk, Hapus Produk & Edit Harga Dinamis | Admin (`/api/admin/products`) | Produk baru tersimpan, dapat dihapus jika belum ada pesanan, dan perubahan harga satuan otomatis memperbarui kalkulasi hemat Paket Bundling. |
| **TC-04** | Guest Checkout, Promo & Anti Price-Tampering | Pelanggan (`/api/orders`) | Harga dari browser diabaikan, total dihitung ulang di backend, promo `KETELABARU` divalidasi, dan stok berkurang atomik (`1x`). |
| **TC-05** | Upload Bukti Transfer & Validasi Magic-Bytes | Pelanggan (`/api/orders/:code/payment-proof`) | File non-gambar ditolak (`400`); gambar PNG valid tersimpan dan status berubah ke `Menunggu Verifikasi`. |
| **TC-06** | Verifikasi Pembayaran & Anti Double-Deduction Stok | Admin (`/api/admin/orders/:id/verify-payment` & `status`) | Persetujuan pembayaran mengubah status ke `Diproses` dan `Selesai` tanpa memotong stok dua kali. |
| **TC-07** | Pembatalan Pesanan Mengembalikan Stok | Admin (`/api/admin/orders/:id/status`) | Mengubah status menjadi `Dibatalkan` mengembalikan stok varian secara atomik. |
| **TC-08** | Kirim & Moderasi Ulasan Pelanggan | Pelanggan & Admin | Ulasan ditolak sebelum status `Selesai` (`400`), dapat dikirim setelah `Selesai`, dan tampil di `/api/bootstrap` setelah disetujui admin. |
| **TC-09** | Generator QR Code Website PNG | Publik (`/api/qr/website.png`) | Mengembalikan gambar PNG valid (`0x89 0x50`) untuk keperluan cetak kemasan/poster. |
| **TC-10** | Laporan Business Intelligence & Export CSV | Admin (`/api/admin/reports/summary` & `export.csv`) | Menghitung omzet riil tanpa data simulasi saat `include_simulated=0` dan menghasilkan CSV dengan header `Kode Pesanan`. |
| **TC-11** | Upload & Hapus Gambar Produk oleh Admin | Admin (`/api/admin/products/:id/image` & `images/:imageId`) | Staf & non-CSRF ditolak (`403`), hapus gambar membersihkan file upload di `/uploads/products/` tanpa menghapus aset bawaan di `/images/`, serta mempromosikan gambar berikutnya. |
| **TC-12** | Ketersediaan Halaman Web Publik & Admin | Browser (`/`, `/admin`, `/akun`, `/promo`, `/lacak`, `/qr-cetak`) | Seluruh halaman merespons `200 OK` dengan `Content-Type: text/html`. |
