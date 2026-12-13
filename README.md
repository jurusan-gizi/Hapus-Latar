# Hapus Latar

Developed by : **Manjilala**

Aplikasi web (PWA) untuk menghapus latar **tanda tangan**, **foto orang**, dan **objek berlatar polos**. Dibuat untuk dosen dan mahasiswa Jurusan Gizi Poltekkes Kemenkes Makassar.

- Semua proses berjalan di perangkat pengguna. Gambar tidak diunggah ke server.
- Bisa dipakai offline setelah dibuka sekali (mode Foto perlu mengunduh model AI ±26 MB satu kali).
- Gratis, tanpa iklan, tanpa fitur berbayar. Semua komponen berlisensi MIT/Apache-2.0 (lihat `LISENSI-PIHAK-KETIGA.md`).

## Fitur
- 3 mode: Tanda Tangan (tanpa AI), Foto Orang (AI MODNet), Latar Polos (pilih warna latar)
- Perbaiki gambar: kecerahan, kontras, saturasi, suhu warna, ketajaman, Auto Perbaiki
- Kuas hapus/pulihkan, urung (undo), zoom
- Putar, cermin, potong manual, potong rapat otomatis
- Latar baru: transparan, putih, merah, biru, abu-abu, warna bebas
- Simpan PNG/JPG dengan pilihan ukuran, bagikan, salin ke clipboard
- Proses beberapa gambar sekaligus + unduh ZIP

## Cara unggah ke GitHub (akun jurusan-gizi)
1. Buka github.com → **New repository** → nama: `hapus-latar` → **Public** → Create.
2. Klik **uploading an existing file**, lalu seret **seluruh isi** folder ini (termasuk folder `lib` dan `icons`). Berkas terbesar 14 MB, masih di bawah batas unggah 25 MB.
3. **Commit changes**.
4. Buka **Settings → Pages** → Source: *Deploy from a branch* → Branch: `main` / `(root)` → **Save**.
5. Tunggu 1–2 menit. Aplikasi tersedia di: `https://jurusan-gizi.github.io/hapus-latar/`

## Menautkan ke Gizi-Link
Tambahkan satu menu/ubin baru di Gizi-Link dengan:
- Nama: **Hapus Latar**
- Keterangan: *Hapus latar tanda tangan & foto, bisa offline*
- Alamat: `https://jurusan-gizi.github.io/hapus-latar/`
- Tampil untuk: dosen dan mahasiswa

Karena Gizi-Link dan Hapus Latar sama-sama di `jurusan-gizi.github.io`, aplikasi ini juga bisa dibuka di dalam panel kanan Gizi-Link (iframe) tanpa masalah.

## Memperbarui aplikasi
Setiap kali mengubah berkas, naikkan nomor versi di `sw.js` (baris `const CACHE = 'hapus-latar-v1.0.1'`) agar perangkat pengguna mengambil versi baru.
