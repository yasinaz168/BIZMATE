# CHANGELOG.md — Riwayat Perubahan Bizmate One

Format: tanggal — deskripsi. Terbaru di atas.

## 2026-12-22 — Kecepatan & aksesibilitas halaman aplikasi

- **Region server dipindah ke Singapura** (`vercel.json`: `sin1`).
  Sebelumnya function berjalan di `iad1` (Washington DC) sementara
  database Supabase ada di `ap-southeast-1` (Singapura), sehingga setiap
  query menempuh jarak antarbenua.
- `/pesanan`, `/pengaturan`, dan detail transaksi memakai helper sesi ber-cache
  (`lib/supabase/session.ts`), tidak lagi mengulang query yang sudah
  dijalankan layout.
- Tombol "Edit & Kirim Ulang" di AI Assistant kini terlihat di perangkat
  sentuh dan saat fokus keyboard; dulu hanya muncul saat hover.
- Skeleton umum setinggi layar agar footer tidak melompat (CLS 0,07).
- Aksesibilitas: kontras label grafik, tanggal percakapan aktif, dan
  tombol halaman nonaktif; nama aksesibel kartu statistik & menu profil
  sesuai teks yang tampil; urutan heading di Pengaturan.

## 2026-12-22 — Perbaikan hasil uji fitur

- **Detail transaksi bisa dibuka dari daftar.** Keterangan di `/transaksi`
  dan "Transaksi terbaru" di dashboard kini menaut ke `/transaksi/[id]`.
  Sebelumnya struk dan pembatalan hampir tidak terjangkau dari UI.
- `/transaksi?page=N` di luar rentang menampilkan halaman terakhir, bukan
  "Gagal memuat transaksi" (PostgREST `PGRST103`).
- Filter di `/transaksi` dan `/laporan` memakai `next/form`: tidak lagi
  memuat ulang seluruh halaman.
- Export CSV laporan memakai pemisah `;` agar terbagi per kolom di Excel
  berlokal Indonesia; metode bayar memakai label Indonesia.
- Laporan mengenal sumber "Pesanan AI" (filter dan rincian).
- Halaman 404 berbahasa Indonesia.
- Rekam suara menampilkan pesan saat gagal (dulu diam saja), mendukung
  Safari/iPhone tanpa WebM (MP4), dan berhenti otomatis setelah 2 menit.

## 2026-12-22 — Perbaikan insight Lighthouse (landing)

- Font Plus Jakarta Sans kini di-host sendiri lewat `next/font/local` +
  paket `@fontsource-variable/plus-jakarta-sans` (satu variable font,
  subset latin). Tidak ada lagi request ke Google Fonts yang memblokir
  render; build tetap tidak butuh koneksi ke Google.
- `experimental.inlineCss` aktif: CSS disisipkan ke HTML, tanpa request
  stylesheet yang memblokir render.
- Matcher `src/middleware.ts` kini hanya memuat rute terlindungi +
  `/login` & `/register`. Halaman publik tidak lagi menjalankan
  middleware. Rute terlindungi baru WAJIB ditambahkan ke
  `PROTECTED_PREFIXES` dan matcher (dijaga `src/middleware.test.ts`).
- Kontras teks persentase di mockup dashboard landing dinaikkan
  (`text-white/40` → `text-white/60`) agar lolos WCAG AA.
- Favicon `src/app/icon.svg` (dari logo) — sebelumnya `/favicon.ico` 404.
- Ajakan daftar yang tampil dua kali di halaman login dihapus satu
  (dari `AuthForm`); yang di footer halaman tetap ada.

## 2026-12-05 — Kartu dashboard bisa diklik & dialog edit produk

- 4 kartu statistik dashboard (penjualan hari ini, penjualan bulan ini,
  transaksi bulan ini, pengeluaran bulan ini) kini membuka `/transaksi`
  dengan filter yang sama dengan cara angkanya dihitung (kalender
  Jakarta, status `completed`). `StatCard` menerima prop `href` opsional.
  Helper murni + test: `src/lib/dashboard/stat-links.ts`.
- Edit produk kini membuka dialog di tengah layar
  (`produk/product-edit-dialog.tsx`, portal + Escape/klik latar untuk
  menutup), bukan form di atas tabel yang harus dicari dengan menggulir.
  Form tambah produk tetap inline. Validasi & simpan tidak berubah
  (`updateProductAction`).

## 2026-12-04 — Audit P1 lanjutan (temuan minor)

- Prompt vision nota (`RECEIPT_VISION_PROMPT`) & order (`ORDER_SYSTEM_PROMPT`)
  kini menyatakan teks gambar/pesan customer hanyalah DATA — perintah di
  dalamnya diabaikan (mitigasi indirect prompt injection). Test baru
  `src/lib/ai/prompt-guards.test.ts`.
- `/pesanan` ditambahkan ke `PROTECTED_PREFIXES` di middleware (sebelumnya
  hanya dijaga layout `(app)`).
- Penolakan karena limiter error (scope AI fail-closed) kini berpesan
  "Layanan AI sedang sibuk…" alih-alih "Terlalu banyak permintaan"
  (`rateLimitMessage`); status tetap 429.

## 2026-12-04 — Perbaikan keamanan hasil audit P1

- **`POST /api/assistant/stt` kini wajib login + rate limit.** Sebelumnya
  route tidak memanggil `auth.getUser()` (middleware tidak menjaga `/api`)
  sehingga siapa pun bisa mengunggah audio dan menghabiskan kuota provider
  STT. Sekarang: 401 tanpa sesi → rate limit scope baru `stt`
  (10/menit + 100/hari per user, 429 + `Retry-After`) → baru body dibaca.
  Body bukan multipart → 400. Test baru `stt/route.test.ts`.
- **`POST /api/assistant/process` dihapus.** Tidak dipakai UI; delegasinya
  mem-`fetch` URL dari header `Host`/`x-forwarded-proto` sambil meneruskan
  cookie (risiko SSRF di balik proxy). Scope rate limit `assistant` ikut
  dihapus.
- **Rate limit fail-closed untuk scope AI berbayar** (`chat`, `order`,
  `ocr`, `stt`) bila Upstash error saat runtime (429, `Retry-After` 30 dtk).
  Scope `save` & `password` tetap fail-open. Tanpa env Upstash perilaku
  tidak berubah (nonaktif).
- **Race konfirmasi vs batal pesanan diperbaiki** (`pesanan/actions.ts`).
  Dulu transaksi dibuat sebelum status order diubah — "Batalkan" di sela
  keduanya menghasilkan order `cancelled` dengan transaksi tetap tercatat.
  Kini status diklaim `pending → confirmed` dulu (UPDATE bersyarat atomik),
  baru transaksi dibuat; insert gagal → klaim dikembalikan. Order
  `confirmed` tanpa `transaction_id` dapat dipulihkan lewat tombol baru
  "Selesaikan Konfirmasi" (idempotent via `request_id`). Test baru
  `pesanan/actions.test.ts`; mock Supabase mendukung `.is()`.
- `npm test` 63 file / 779 test lulus; `npx tsc --noEmit` & `npm run build`
  sukses. Tanpa migration DB.

## 2026-12-03 — Lupa kata sandi + ganti kata sandi di Pengaturan

- Login: tautan "Lupa kata sandi?" → `/lupa-password` → email berisi
  link → `/auth/callback` → `/atur-ulang-password` → `/login?reset=success`.
  Jawaban permintaan link seragam (tidak membocorkan email terdaftar).
- `/atur-ulang-password` hanya untuk sesi dari link pemulihan (klaim
  `amr` "recovery" ≤30 menit, `getClaims`); setelah berhasil semua sesi
  dikeluarkan. Link gagal/kedaluwarsa → `/lupa-password?error=link`.
- Pengaturan: kartu "Ganti Kata Sandi" — wajib kata sandi lama
  (`verifyCurrentPassword`, client sementara tanpa cookie); berhasil →
  perangkat lain dikeluarkan. Input kata sandi punya tombol tampil/sembunyi.
- Rate limit baru scope `password` (5/10 menit + 20/hari).
- Logika murni `src/lib/auth/password.ts` (+ test). Tests baru:
  password, change-password, password-reset. `npm test` 765 lulus;
  `npm run build` sukses. Tanpa migration DB.
- Perlu dicek di Supabase: Auth → URL Configuration → Redirect URLs
  mengizinkan `https://bizmate-one.vercel.app/auth/callback**`.

## 2026-12-03 — Menu profil toko + konfirmasi keluar

- Tombol avatar di header tidak lagi langsung keluar. Klik → panel
  profil toko (`profile-menu.tsx`): nama toko, kategori, telepon, email
  pemilik, tautan "Ubah profil toko" (/pengaturan), dan tombol Keluar.
- Keluar selalu lewat dialog "Apakah kamu yakin ingin keluar?"
  (`sign-out-confirm.tsx`, Batal / Ya, keluar). Berlaku juga untuk
  tombol Keluar di drawer mobile dan halaman Pengaturan.
- Data profil dari server (layout: `getCurrentBusiness` + `getCurrentUser`).
  Dialog dirender via portal (header memakai backdrop-blur).
- Test baru `sign-out-confirm.test.ts` (signOutAction hanya dipanggil
  dari dialog). `npm test` 743 lulus; `npm run build` sukses.

## 2026-12-03 — Fix scan nota: model vision default diganti ke Qwen 3.8 27B

- Gejala produksi: "Gagal memproses gambar nota". Log Vercel: Groq
  menjawab HTTP 404 untuk `meta-llama/llama-4-scout-17b-16e-instruct`
  — model sudah dihapus dari Groq.
- `DEFAULT_VISION_MODEL` → `qwen/qwen3.8-27b` (satu-satunya model vision
  GA di Groq). JSON mode tetap dipakai; Groq otomatis memisahkan
  reasoning dari `content`, jadi parser tidak perlu diubah.
- `OCR_VISION_MODEL` tetap bisa dipakai untuk override tanpa deploy kode.

## 2026-12-03 — Migration 00009 & 00010 dijalankan di produksi

- Supabase produksi sebelumnya baru sampai 00008: diskon kasir, void,
  laba kotor (HPP), dan edit/kirim ulang chat gagal di produksi.
- 00009 (DELETE `ai_messages` + policy `ai_messages_delete_own`) lalu
  00010 (`discount`, `voided_at`, `void_reason`, `unit_cost`,
  `create_sale` 5 argumen, `void_sale`) dijalankan berurutan, isi file
  persis, masing-masing dalam `begin … commit`.
- Verifikasi: kolom & fungsi ada; EXECUTE hanya untuk `authenticated`
  (anon ditolak); `void_sale` SECURITY DEFINER, `create_sale` INVOKER;
  data lama `discount = 0`. Definisi `create_sale` lama = 00005.
- Catatan: `unit_cost` transaksi lama (termasuk data demo) NULL →
  laba kotor hanya terhitung untuk penjualan setelah migration ini.

## 2026-12-03 — Scan nota: foto → draf transaksi via Groq vision (`llm-vision`)

- Provider OCR baru `llm-vision` (`src/lib/ocr/llm-vision.ts`): model
  vision kompatibel OpenAI (default Groq
  `meta-llama/llama-4-scout-17b-16e-instruct`, override
  `OCR_VISION_MODEL`) membaca foto nota → transkripsi + struktur JSON.
  Aktif bila `OCR_PROVIDER=llm-vision` + `LLM_API_KEY`; tanpa key → mock.
- `validateReceiptStructure` (`validate-structure.ts`): anti angka
  karangan — "read" hanya bila nilai ada di transkripsi; tidak cocok /
  tidak konsisten / tanggal masa depan → "needs_review".
- `/api/assistant/nota`: **rate limit baru scope `ocr`** (10/menit +
  100/hari) — sebelumnya endpoint OCR tanpa rate limit.
- UI scanner: foto dikecilkan di browser (≤1600px, JPEG 85%), tabel
  item + tanda "perlu dicek", rincian item otomatis ke catatan.
- Tidak ada migration DB. Tests baru: validate-structure, llm-vision,
  draft-view, rate-limit route, register & structure (llm-vision).
  `npm test` 739 lulus; `npm run build` sukses.
- Deploy: set `OCR_PROVIDER=llm-vision` (dan bila perlu
  `OCR_VISION_MODEL`) di Vercel; pastikan `LLM_API_BASE_URL` Groq.

## 2026-12-03 — Sinkronisasi dokumentasi dengan kode + riset pengguna

- **Tidak ada perubahan kode aplikasi** — dokumentasi saja.
- Docs disinkronkan dengan migration 00009/00010 yang sudah ada di kode:
  void transaksi (`void_sale`, detail transaksi), struk digital
  `/struk/[id]`, diskon & snapshot HPP di kasir, DELETE `ai_messages`
  untuk edit & kirim ulang (`FEATURES_DOCUMENTATION`, `KNOWN_LIMITATIONS`,
  `PROJECT_CONTEXT`, `DATABASE_SCHEMA`).
- `SYSTEM_ARCHITECTURE`: 8 tabel (bukan 7), daftar route sesuai kode
  (`/pesanan`, `/struk/[id]`, legal `/kebijakan-privasi` &
  `/ketentuan-layanan`, API lengkap); route marketing `/fitur`, `/harga`,
  `/demo` dll. ditandai belum ada.
- `PROJECT_CONTEXT`: status OCR diperbaiki (UI scanner sudah ada; yang
  belum adalah draft terstruktur untuk Google Vision).
- Baru: `docs/USER_RESEARCH.md` — ringkasan anonim survei IRIS (6 UMKM,
  Kutai Timur) dan implikasi prioritas; celah baru dicatat: kategori
  transaksi, pemisahan uang pribadi/usaha, halaman demo.

## 2026-12-02 — Perbaikan AI Chat Assistant (konteks riwayat, deteksi pertanyaan, JSON & edit pesan)

- **Deteksi pertanyaan data (`src/lib/ai/reply.ts`)**: `looksLikeDataQuestion` tidak lagi menganggap
  semua kalimat berakhiran `?` sebagai pertanyaan data database (mencegah sapaan seperti `"halo?"`
  atau `"kamu bisa apa?"` memaksa `tool_choice: "required"` atau memicu pesan keterbatasan simulasi).
- **Riwayat percakapan LLM (`src/app/api/assistant/chat/route.ts`)**: prefix `[transaksi terkait]`
  hanya disematkan bila pesan asisten benar-benar memiliki `structured_data.transaction` (disertai
  ringkasan drafnya), bukan untuk setiap pesan asisten biasa.
- **Format JSON & Mode Simulasi (`src/lib/ai/llm.ts`, `src/lib/ai/mock-parser.ts`)**: menyertakan
  `response_format: { type: "json_object" }` pada respons akhir tanpa tools agar provider tidak
  membalas teks polos yang memicu `parse_error`, serta menambahkan balasan natural untuk sapaan,
  terima kasih, dan pertanyaan bantuan di Mode Simulasi.
- **Edit & Kirim Ulang pesan baru (`src/app/api/assistant/chat/route.ts`, `src/components/assistant/chat.tsx`)**:
  `/api/assistant/chat` mengembalikan `userMessageId` sehingga ID pesan optimis di UI diperbarui
  ke UUID DB dan bisa langsung diedit/hapus ulang tanpa reload halaman; parsing JSON respons
  dibuat aman untuk error non-JSON.

## 2026-11-30 — Perbaikan AI Chat (pesan tidak nyambung) + integrasi data

- **BUG KRITIS diperbaiki** (`/api/assistant/chat`): riwayat diambil dari DB *sebelum* pesan
  pengguna disimpan, lalu dikirim ke LLM tanpa pesan terbaru → AI menjawab pesan SEBELUMNYA
  (percakapan baru: tanpa pesan pengguna → sapaan generik / HTTP 400 pada model Qwen).
  Kini pesan saat ini selalu ditambahkan di akhir riwayat. Tes regresi di `history.test.ts`.
- AI Assistant terintegrasi data lewat tool-calling read-only (`src/lib/ai/tools.ts`):
  ringkasan bisnis, laporan periode, daftar transaksi, pencarian produk + katalog di prompt.
- Balasan deterministik server (`src/lib/ai/reply.ts`): preview transaksi, pesan error provider
  spesifik (model/API key/kuota), pengecekan angka (`grounding.ts`), anti-pengulangan.
- Laporan detail (filter, perbandingan periode, laba kotor, export CSV), struk digital,
  diskon & pembatalan transaksi POS. Migration baru: `00010_pos_professional.sql`.
- Kode error provider aman dicatat sebagai `provider_code` di log server.

## 2026-11-29 — Unified AI Processing Layer

- **`POST /api/assistant/process`**: entrypoint tunggal untuk semua input AI —
  `type: "text"` → delegasi ke `/api/assistant/chat`, `type: "image"` →
  `/api/assistant/nota`, `type: "audio"` → `/api/assistant/stt`. Response
  seragam `{ type, provider, simulation, result, warnings[] }`.
- Rate limit scope baru `"assistant"` (10/menit + 200/hari per user).
- Endpoint lama (`/chat`, `/nota`, `/stt`, `/orders`) tetap berfungsi —
  `/process` adalah lapisan di atasnya.

## 2026-11-28 — Speech-to-Text (STT)

- **Speech-to-Text (STT)**: audio → teks (OpenAI Whisper) untuk mengalirkan ke flow LLM/Order.
  - Backend: `src/lib/stt/` (config, types, mock, whisper, registry) + test `mock.test.ts`.
  - API: `POST /api/assistant/stt` — multipart `audio` ≤25MB, MIME MP3/WAV/WebM → Whisper (bila `STT_API_KEY`) atau mock.
  - UI: `AudioRecorder` (`src/components/audio-recorder.tsx`) — tombol mic → MediaRecorder browser → record WebM → POST ke STT → teks masuk ke chat/notes. Dipasang di `/assistant` (sebelah tombol kirim) dan `/transaksi/baru` (sebelah textarea catatan).
  - Fallback mock berlabel `[SIMULASI]` jujur.
  - Docs: `AI_INTEGRATION.md` (tambah section STT), `API_DOCUMENTATION.md` (tambah endpoint `/api/assistant/stt`).

## 2026-11-28 — Basic Reports & AI Order Intelligence

- **Laporan (`/laporan`)**: halaman ComingSoon diganti laporan nyata —
  preset periode (hari ini/7 hari/30 hari/bulan ini/bulan lalu/kustom
  `from`/`to` kalender Jakarta), ringkasan pemasukan/pengeluaran/laba
  bersih/jumlah transaksi, grafik harian/bulanan (Recharts), top produk,
  rincian metode pembayaran, 15 transaksi terbaru, dan export CSV via
  `GET /api/reports/export` (rentang sama, delimiter `;` untuk Excel
  id-ID). Hanya `status='completed'` yang dihitung (aturan R1);
  agregasi dibatasi `REPORT_MAX_ROWS=5000` baris dengan peringatan
  `truncated` yang jujur.
  - Lib baru: `src/lib/reports/{params,aggregate,data}.ts` + tests.
- **AI Order Intelligence (`/pesanan`)**: pesan customer (mis. WhatsApp)
  → AI menyusun DRAFT order → pengguna konfirmasi → transaksi income
  `source='ai_order'`.
  - Migration `00008_orders_ai_order.sql`: tabel `orders` (RLS
    owner-only, tanpa DELETE — batal via status `cancelled`), unique
    partial index `orders_business_request_uidx` untuk idempotency,
    dan perluasan CHECK `transactions.source` dengan `'ai_order'`.
  - `POST /api/assistant/orders`: auth → validasi message/request_id →
    rate limit scope `order` (10/menit + 200/hari) → business_id dari
    lookup server → `runOrderParser` (LLM atau Mode Simulasi
    `order-mock.ts`, berlabel jujur) → `validateOrderDraft` (total
    dihitung ulang server) → INSERT `orders` status `pending`.
    `request_id` sama → replay order lama, tanpa baris baru.
  - Server actions `confirmOrderAction`/`cancelOrderAction`: validasi
    ulang `parsed_items` dari DB, insert transaksi dengan
    `request_id = order.id` (idempotency ganda), guard
    `.eq("status","pending")` anti race.
  - UI `/pesanan`: form tempel pesan + daftar order + konfirmasi/batal;
  nav sidebar & drawer mobile ditambah item "Pesanan".
- **Penyesuaian terkait**: `TransactionSource` & badge/filter
  transaksi kini mengenal `ai_order` ("Pesanan AI").
- **Tests**: +6 berkas test (params/aggregate/data reports,
  validate/confirm/view orders, order-mock, route orders) — total
  658 test hijau; `npm run build` sukses.
- **Catatan deployment**: migration 00008 harus dijalankan manual di
  Supabase SQL Editor setelah 00007.

## 2026-11-01 — Dokumentasi Sistem & AI Agent Onboarding

- Dibuat `AGENTS.md` (instruksi utama untuk AI agent) dan 13 dokumen di
  `docs/` berdasarkan audit kode aktual: PROJECT_CONTEXT,
  SYSTEM_ARCHITECTURE, DATABASE_SCHEMA, FEATURES_DOCUMENTATION,
  BUSINESS_LOGIC, API_DOCUMENTATION, AI_INTEGRATION, SECURITY,
  DEVELOPMENT_GUIDELINES, DEPLOYMENT_GUIDE, SYSTEM_DEPENDENCIES,
  KNOWN_LIMITATIONS, CHANGELOG (file ini).
- **Tidak ada perubahan kode aplikasi** — dokumentasi saja.

## Sebelum 2026-11-01 — Riwayat dari kode & README (rekonstruksi)

Berikut tahapan yang terdokumentasi di `README.md` dan migration files
(tidak ada git history granular sebelum inisialisasi repo):

- **Tahap 1** — Auth Supabase (register/login/callback, profiles trigger).
- **Tahap 2** — Dashboard dengan data transaksi nyata (stat, chart 14
  hari, top produk, insight rule-based).
- **Tahap 3** — CRUD transaksi manual (`transaksi/baru`, validator,
  idempotency request_id).
- **Tahap 4** — AI Chat Assistant → transaksi (`/api/assistant/chat`,
  `/save`, Mode Simulasi + LLM, rate limit, preview→konfirmasi).
- **Tahap 5 (P5.1–P5.4.4)** — Produk/katalog, POS checkout dengan RPC
  `create_sale` atomik + stok, daftar transaksi dengan filter/search/
  pagination/summary, detail transaksi + items, input manual final.
- **Tahap 6 (sebagian)** — OCR backend (`/api/assistant/nota`, mock +
  Google Vision provider, image validation, structure draft).
- **Migration 00001–00007** — skema inti, RLS, security hardening,
  grants, POS, mutation policies, conversation management.
- **AI-R1/R3/R4** — perbaikan riwayat chat (14 pesan terbaru), rate
  limiting, klarifikasi konteks parser simulasi.
- **Integrasi** — GitHub repo `yasinaz168/BIZMATE`, deploy Vercel
  `bizmate-one.vercel.app`, env Supabase Production.

## Catatan

- Git history baru dimulai pada inisialisasi repository (commit awal
  `85ad57d`). Perubahan sebelum itu direkonstruksi dari kode & README.
- Untuk detail per-file, lihat `git log` setelah repo aktif.
