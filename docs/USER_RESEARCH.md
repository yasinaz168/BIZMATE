# USER_RESEARCH.md — Riset & Validasi Pengguna Bizmate One

Ringkasan hasil riset pengguna yang dipakai untuk menentukan prioritas
fitur. **Data mentah (nama, nomor WhatsApp, nama usaha) TIDAK disimpan
di repository** — dokumen ini hanya memuat ringkasan anonim (R1–R6).

---

## Survei IRIS — Kebutuhan & Validasi Solusi AI untuk UMKM

- **Tanggal pengisian**: 1 Desember 2026 (Google Form).
- **Responden**: 6 UMKM, semuanya di Sangatta / Kutai Timur.
- **Sifat data**: survei kebutuhan **sebelum** produk dipakai — bukan
  review penggunaan. Responden belum mencoba Bizmate One.
- **Persetujuan**: 6/6 bersedia jawabannya dipakai untuk riset &
  pengembangan.

### Profil responden

| | Jenis usaha | Lama usaha | Orang terlibat | Cara mencatat | Frekuensi |
|---|---|---|---|---|---|
| R1 | Kuliner | > 5 tahun | > 10 | Aplikasi keuangan | Setiap transaksi |
| R2 | Kerajinan tangan | 4–5 tahun | 2–3 | Excel/Sheets | Sebulan sekali |
| R3 | Kerajinan tangan | 1–3 tahun | 4–5 | Aplikasi keuangan | Setiap hari |
| R4 | Kuliner | 1–3 tahun | 2–3 | Excel/Sheets | Setiap hari |
| R5 | Kuliner | > 5 tahun | 2–3 | Excel/Sheets | Tidak rutin |
| R6 | Produksi/manufaktur | > 5 tahun | 2–3 | Belum rutin | Tidak rutin |

- 5/6 memakai aplikasi HP/komputer hampir setiap hari (1 pernah, kini
  tidak).
- 5/6 sering memakai ChatGPT/Gemini — terutama promosi, caption,
  desain, brainstorming.

### Kebutuhan (pilihan ganda) vs status fitur

| Kebutuhan | Peminat | Status Bizmate One |
|---|---|---|
| Memotret nota/struk | **6/6** | ◐ `llm-vision` (Groq) menyusun draft terstruktur (2026-12-03) — belum diuji dengan foto nyata |
| Catat uang masuk/keluar lewat chat | 5/6 | ✅ AI Chat Assistant |
| Kelompokkan pemasukan/pengeluaran otomatis | 5/6 | ❌ `transactions` tanpa kolom kategori |
| Laporan keuangan otomatis | 4/6 | ✅ `/laporan` + export CSV |
| Mengetahui keuntungan & pengeluaran | 4/6 | ✅ laba/rugi + laba kotor (HPP, 00010) |
| Saran mengembangkan usaha | 3/6 | ◐ insight rule-based, belum LLM |

### Kesulitan & kekhawatiran

- Kesulitan: **uang pribadi & usaha tercampur (3/6)**, lupa mencatat
  (2/6), nota hilang (2/6), sulit tahu saldo tersedia (1/6).
- Kekhawatiran: **keamanan data (3/6)**, biaya mahal (1/6).
- Minat: **6/6 sangat tertarik**; kesediaan mencoba: 2 "ya",
  **4 "ingin melihat cara kerjanya dulu"**.

### Permintaan terbuka (diringkas)

- Akses berbeda untuk owner dan karyawan di kasir (R4) → ❌ belum ada
  (1 user = 1 bisnis).
- Percakapan AI yang natural, "tidak seperti bot" (R3).
- Aplikasi kasir yang ada dinilai kurang sehingga membuat sistem
  sendiri di Google Sheets (R2) → peluang untuk Kasir/POS.
- Pencatatan tertata agar bisa melihat peluang usaha baru (R1).

### Implikasi prioritas (usulan, belum diputuskan)

1. **Foto nota → draft transaksi** untuk provider OCR nyata (6/6).
2. **Kategori transaksi otomatis** — butuh migration baru.
3. **Demo/onboarding + komunikasi keamanan data** (4/6 ingin lihat
   dulu, 3/6 khawatir data; RLS sudah ada tapi belum dikomunikasikan;
   halaman `/demo` belum ada).
4. Berikutnya: pemisahan uang pribadi/usaha (prive), akses karyawan,
   pengingat mencatat.

### Keterbatasan data

- Sampel kecil (n=6) dan satu wilayah — indikatif, bukan representatif.
- Ada jawaban tidak konsisten (R5 menjawab "belum pernah" memakai AI
  tetapi mengisi kegunaan AI) dan jawaban yang tidak sesuai pertanyaan
  (R1: "naikkan omset" sebagai kesulitan mengelola uang).
