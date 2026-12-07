# PANDUAN PENGGUNAAN WEBSITE KETELA KITA

## 1. Panduan untuk Pelanggan

### A. Memesan Produk (Tanpa Wajib Login / Guest Checkout)
1. Buka halaman utama (`http://localhost:3000`) atau scan QR Code dari kemasan/poster.
2. Pada bagian **Katalog Produk**, pilih varian **Ketela Mustofa + Teri** (*Original* atau *Pedas*), atur jumlah, lalu klik **+ Tambah ke Keranjang**.
3. Untuk membeli paket lebih irit, gulir ke bagian **Paket Hemat KETELA KITA**, tentukan kombinasi tepat 3 pcs (*Original* dan/atau *Pedas*), lalu klik **+ Tambah Paket Hemat ke Keranjang**.
4. Di panel **Keranjang & Checkout**:
   - Ubah jumlah atau hapus item jika diperlukan.
   - Jika memiliki kode diskon (contoh: `KETELABARU`), masukkan di kolom **Kode Promo** lalu klik **Terapkan**.
   - Isi **Nama Lengkap**, **Nomor WhatsApp**, pilih **Ambil Langsung** atau **Kirim ke Alamat**, serta pilih **Metode Pembayaran**.
   - Klik **Buat Pesanan Sekarang**.

### B. Pembayaran & Pelacakan Pesanan
1. Setelah checkout, Anda akan diarahkan ke halaman `/lacak?code=KK-...`. Simpan **Kode Transaksi** tersebut.
2. **Transfer Bank Manual:** Transfer sesuai nominal yang tertera ke rekening UMKM KETELA KITA, lalu unggah foto bukti transfer pada formulir di halaman lacak.
3. **QRIS (Simulasi Akademis):** Karena merchant QRIS resmi belum didaftarkan, halaman akan menampilkan label peringatan simulasi. Klik **Simulasikan QRIS Berhasil (Demo)** untuk menguji alur demonstrasi.
4. **Bayar Langsung:** Bayar tunai saat mengambil produk di stand atau saat pesanan tiba.

### C. Memberikan Ulasan Produk
1. Setelah admin mengubah status pesanan menjadi **Selesai**, buka kembali halaman **Lacak Pesanan** dengan kode transaksi Anda.
2. Isi rating bintang (1–5) dan komentar pada **Formulir Ulasan**, lalu klik **Kirim Ulasan**.
3. Ulasan akan tampil di halaman utama setelah disetujui admin.

---

## 2. Panduan untuk Admin & Staf

### A. Masuk ke Dashboard
1. Buka `http://localhost:3000/admin`
   - **Role Staf** dapat mengelola pesanan, verifikasi pembayaran, melihat stok, pelanggan, dan moderasi ulasan, namun tidak dapat mengubah harga produk, promo, pengeluaran, laporan BI, dan pengaturan bisnis utama.

### B. Mengelola Pesanan & Verifikasi Pembayaran
1. Buka tab **Pesanan & Bayar**.
2. Klik tombol **Kelola** pada baris pesanan.
3. Untuk pesanan Transfer Bank yang sudah mengunggah bukti, periksa foto bukti transfer lalu klik **Terima Pembayaran** atau **Tolak Bukti**.
4. Ubah status pemrosesan pesanan secara bertahap (`Diproses` → `Siap Diambil` → `Selesai`). Jika pesanan dibatalkan, stok akan otomatis dikembalikan.

### C. Mengelola Produk, Stok, Promo & Laporan BI (Khusus Admin)
- **Produk & Bundling:** Ubah harga satuan, harga paket, jumlah isi paket, deskripsi, atau unggah foto produk terbaru.
- **Stok & Inventaris:** Catat stok masuk dari produksi baru atau penyesuaian stok manual; pantau peringatan stok menipis.
- **Promosi:** Buat kode diskon persen atau nominal tetap beserta tanggal berlaku dan minimal belanja.
- **Laporan BI & Biaya:** Lihat grafik tren harian/mingguan/bulanan, catat pengeluaran operasional untuk menghitung estimasi keuntungan bersih, serta klik **Export CSV / Excel**.
- **Pengaturan & QR:** Perbarui URL website target QR Code, rekening bank, slogan, dan unduh QR Code PNG siap cetak untuk kemasan/poster di `/qr-cetak`.