# Lisensi Komponen Pihak Ketiga

Aplikasi **Hapus Latar** (lisensi MIT, lihat `LICENSE`) memakai komponen berikut. Semuanya gratis dan berlisensi terbuka yang mengizinkan pemakaian oleh institusi, termasuk modifikasi dan distribusi ulang. Tidak ada komponen berbayar, berlangganan, atau berlisensi "non-komersial".

| Komponen | Versi | Lisensi | Pemilik | Lokasi di repo |
|---|---|---|---|---|
| Transformers.js | 4.3.2 | Apache-2.0 | Hugging Face | `lib/transformers.min.js` (teks lisensi: `lib/LICENSE-transformers-js.txt`) |
| ONNX Runtime Web | 1.31.0-dev | MIT | Microsoft | `lib/ort-wasm-simd-threaded.mjs`, `lib/ort-wasm-simd-threaded.wasm` (teks lisensi: `lib/LICENSE-onnxruntime-web.txt`) |
| Model MODNet (`Xenova/modnet`) | – | Apache-2.0 | ZHKKKe (MODNet), dikonversi Xenova | Tidak disimpan di repo; diunduh sekali dari huggingface.co lalu disimpan di perangkat pengguna |

Algoritme mode **Tanda Tangan** dan **Latar Polos** ditulis sendiri untuk aplikasi ini (tanpa pustaka luar).

Komponen yang **sengaja tidak dipakai** karena lisensinya membatasi:
- `@imgly/background-removal` (AGPL-3.0, mewajibkan seluruh kode turunan dibuka dengan syarat ketat)
- `briaai/RMBG-1.4` dan RMBG-2.0 (hanya untuk non-komersial / perlu lisensi berbayar)
- Layanan API seperti remove.bg (berbayar dan mengunggah gambar ke server)
