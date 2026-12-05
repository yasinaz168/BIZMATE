# FEATURES_DOCUMENTATION.md — Inventaris Fitur Bizmate One

Klasifikasi: ✅ VERIFIED · ◐ PARTIAL · ⏳ UI_ONLY · ❌ NOT_IMPLEMENTED.
VERIFIED berarti kode + test/implementasi nyata ada — bukan sekadar UI.

## 1. Autentikasi & Manajemen Pengguna

- **Status**: ✅ VERIFIED
- **Tujuan**: Daftar/login pemilik bisnis.
- **Frontend**: `src/app/(auth)/login`, `register` + komponen
  `components/auth/`.
- **Backend**: Server actions `src/app/(auth)/actions.ts`
  (`signUpAction`, `signInAction`, `signOutAction`).
- **Alur**: validasi server (email regex, password ≥8, konfirmasi sama)
  → `supabase.auth.signUp/signInWithPassword` → redirect aman via
  `safeInternalPath` → email confirm → `/auth/callback` → `/onboarding`.
- **DB**: `auth.users` (Supabase) + trigger → `profiles`.
- **Error handling**: pesan error diterjemahkan `translateAuthError`
  (Bahasa Indonesia), tidak membocorkan detail.
- **Lupa kata sandi** (2026-12-03): link "Lupa kata sandi?" di login →
  `/lupa-password` (kirim link email) → `/auth/callback` →
  `/atur-ulang-password` (hanya sesi dari link pemulihan, ≤30 menit) →
  semua sesi dikeluarkan → `/login?reset=success`. Link harus dibuka di
  browser yang sama (PKCE).

## 2. Onboarding Bisnis

- **Status**: ✅ VERIFIED
- **Tujuan**: Setiap user baru membuat profil bisnis (1 user = 1 bisnis).
- **File**: `src/app/onboarding/page.tsx` + `actions.ts`
  (`saveBusinessAction`).
- **Alur**: update `profiles` (full_name, phone) → insert `businesses`
  (owner_id = auth.uid()) → redirect `/dashboard`. Error `23505`
  (sudah punya bisnis) → langsung `/dashboard`.
- **Validasi**: nama 2–120, kategori wajib, full_name ≥2.
- **Guard**: layout `(app)` me-redirect ke `/onboarding` bila user belum
  punya business.

## 3. Dashboard Penjualan

- **Status**: ✅ VERIFIED
- **File**: `src/app/(app)/dashboard/page.tsx` +
  `src/lib/dashboard-data.ts` + `src/lib/insight.ts`.
- **Isi**:
  - Stat cards: penjualan hari ini, bulan ini, jumlah transaksi bulan
    ini, pengeluaran. Tiap kartu bisa diklik → `/transaksi` dengan filter
    yang sama dengan perhitungannya (tanggal Jakarta, jenis, status
    `completed`) — `src/lib/dashboard/stat-links.ts`.
  - Grafik tren 14 hari (Recharts `AreaChart`).
  - Top produk terjual.
  - 6 transaksi terbaru.
  - Insight otomatis (rule-based dari data nyata, mis. "produk terlaris",
    "pengeluaran terbesar").
- **Sumber data**: query `transactions` dengan filter tanggal
  Asia/Jakarta; hanya `status='completed'`.
- **Error**: `logDbError` → pesan generik ke user.

## 4. Daftar Transaksi

- **Status**: ✅ VERIFIED
- **File**: `src/app/(app)/transaksi/page.tsx` +
  `src/lib/transactions/{filters,view,badge-variants}.ts`.
- **Fitur**: search `q` (title/notes ILIKE, disanitasi), filter
  type/source/payment_method/status/tanggal from-to, pagination
  10/halaman (`PAGE_SIZE`), summary pemasukan/pengeluaran dari SEMUA
  baris terfilter (bukan hanya halaman — `openTransactionTotals`,
  dibatasi `SUMMARY_MAX_ROWS=2000`).
- **Keamanan**: semua parameter URL dinormalisasi/dibuang di server;
  `business_id` dari lookup server; ordering stabil
  `transacted_at desc, id desc`.
- **Badge**: source (POS/AI Chat/Nota/Manual), status (Selesai/Draf/
  Dibatalkan), type (Pemasukan/Pengeluaran).

## 5. Detail Transaksi

- **Status**: ✅ VERIFIED
- **File**: `src/app/(app)/transaksi/[id]/page.tsx` +
  `src/lib/transactions/detail.ts`.
- **Fitur**: info lengkap transaksi (tanggal+jam WIB, metode bayar,
  notes, request_id untuk POS), daftar `transaction_items` untuk
  transaksi POS (nama snapshot `product_name`).
- **Guard**: `params.id` harus UUID valid; transaksi bisnis lain →
  tampilan "tidak ditemukan" yang sama (tidak membocorkan eksistensi).
- **Aksi** (`transaction-actions.tsx`, migration 00010):
  - **Struk / Cetak** → `/struk/[id]` (struk digital siap cetak;
    business_id dari lookup server + RLS).
  - **Batalkan transaksi (void)** → `voidSaleAction` → RPC `void_sale`
    (SECURITY DEFINER, verifikasi kepemilikan via `auth.uid()`).
    Berlaku untuk transaksi semua sumber yang belum `void`; alasan
    opsional ≤300 karakter (`void_reason`, `voided_at`); stok item
    dikembalikan ATOMIK; idempotent (void dua kali tidak mengembalikan
    stok dua kali). Transaksi tidak dihapus — tetap tersimpan sebagai
    jejak dan dikecualikan dari laporan (`status <> 'completed'`).

## 6. Input Transaksi Manual

- **Status**: ✅ VERIFIED
- **File**: `src/app/(app)/transaksi/baru/` +
  `src/lib/transactions/manual-validate.ts`.
- **Field**: type (income/expense), title (≤160), quantity (>0,
  numeric(12,2)), unit_price (≥0), transacted_at (hari kalender Jakarta,
  tidak boleh masa depan), payment_method (4 pilihan), notes (≤500),
  request_id (UUID — dibuat klien untuk idempotency).
- **Aturan**: `total = round2(quantity × unit_price)` dihitung SERVER;
  format angka Indonesia ("75.000" → 75000, "1.500,5" → 1500.5);
  idempotent — request_id sama + payload sama → replay transaksi lama,
  payload beda → error `PAYLOAD_MISMATCH`.
- **Insert**: `transactions` dengan `source='manual'`,
  `status='completed'`.

## 7. Katalog Produk

- **Status**: ✅ VERIFIED
- **File**: `src/app/(app)/produk/page.tsx` + `product-catalog.tsx` +
  `src/lib/products/{validate,format,actions}.ts`.
- **Fitur**: list produk (semua milik bisnis), search, tambah, edit,
  toggle `is_active` (nonaktif = tidak dijual di kasir), stat cards
  (total/aktif/nonaktif). Form tambah tampil inline di atas daftar;
  form edit tampil sebagai dialog di tengah layar
  (`product-edit-dialog.tsx`) agar tidak perlu menggulir ke atas.
- **Field**: name (1–160), category (≤80), selling_price (≥0),
  unit_cost (opsional ≥0), stock (opsional ≥0, NULL = tak dilacak),
  unit (≤40), is_active.
- **Aksi server**: `createProductAction`, `updateProductAction`,
  `setProductActiveAction` — semua validasi ulang via `validateProduct`.
- **Catatan**: tidak ada hard delete; produk nonaktif tetap di histori
  transaksi (product_name snapshot di items).

## 8. Kasir / POS

- **Status**: ✅ VERIFIED
- **File**: `src/app/(app)/kasir/page.tsx` + `pos-client.tsx` +
  `src/lib/pos/{cart,validate,actions,format}.ts` + migration 00005.
- **Alur**: pilih produk aktif → keranjang (client, immutable helpers
  `addToCart`/`changeQuantity`/`removeFromCart`/`sumSale`) → checkout
  dengan `request_id` UUID → `createSaleAction` → RPC `create_sale`.
- **RPC `create_sale`** (DB, atomik): validasi semua produk milik
  bisnis & aktif, hitung subtotal per item `round2(qty × harga DB)`,
  tolak stok kurang (bila stock NULL = tak dilacak, boleh), kurangi
  stok, insert `transactions` (source='pos', status='completed',
  payment_method wajib) + `transaction_items` (snapshot
  product_name/unit_price). Idempotent: request_id sama → replay
  hasil lama (`idempotent_replay=true`); request_id sama payload beda
  → error.
- **Diskon & HPP (migration 00010)**: diskon Rupiah per transaksi
  (`transactions.discount`, input di kasir hanya tampilan — server
  memvalidasi & menghitung `total = subtotal − diskon`);
  `transaction_items.unit_cost` menyimpan snapshot modal (HPP) per unit
  saat terjual, dipakai laporan untuk laba kotor.
- **Batas**: maks 100 item, qty numeric(12,2), notes ≤500.
- **Keamanan**: browser hanya kirim product_id+quantity; harga/nama/
  total 100% dari DB.

## 9. AI Chat Assistant (Transaksi)

- **Status**: ✅ VERIFIED
- **File**: `src/app/(app)/assistant/page.tsx` +
  `components/assistant/{chat,conversation-list}.tsx` +
  `src/app/api/assistant/{chat,save}/route.ts` + `src/lib/ai/*`.
- **Fitur**: percakapan multi-turn (maks 14 pesan terakhir sebagai
  konteks), ekstraksi transaksi → preview form yang bisa diedit →
  konfirmasi → simpan ke `transactions` (source='ai_chat').
- **Mode**: LLM asli (bila `LLM_API_KEY`) atau Mode Simulasi
  (rule-based `mock-parser.ts`) — UI menandai simulasi.
- **Keamanan**: rate limit (10 chat/menit + 200/hari via Upstash;
  nonaktif bila Redis tak dikonfigurasi, fail-closed bila Redis error),
  validasi output AI
  (`validateTransaction`), simpan hanya via `/api/assistant/save`
  dengan konfirmasi user, idempotency request_id.
- **Konversasi**: `?conversation=<uuid>` — id harus UUID valid DAN
  milik bisnis user (dicek di page server).

## 10. AI Receipt Scanner (OCR)

- **Status**: ◐ PARTIAL — provider `llm-vision` (Groq, model vision)
  menghasilkan draft terstruktur yang divalidasi & dicek silang; kode +
  test ada, belum diverifikasi dengan foto nota nyata di produksi.
  Google Vision masih hanya rawText.
- **Alur llm-vision**: foto dikecilkan di browser → `POST
  /api/assistant/nota` (rate limit `ocr`) → model membaca foto →
  `validateReceiptStructure` (status read/needs_review/unread per field)
  → UI menampilkan tabel item + tanda "perlu dicek" → pengguna koreksi
  → `/api/assistant/nota-save` menyimpan SATU transaksi
  (`source='receipt_scan'`) sebesar total; rincian item di catatan.
- **File**: `src/app/api/assistant/nota/route.ts` +
  `src/lib/ocr/{provider,registry,mock,google-vision,config,structure,image-validate,types,register}.ts`.
- **Backend**: POST multipart `image` → auth → validasi (≤10MB,
  JPG/PNG/WebP, magic bytes otoritatif) → provider OCR →
  `structureReceipt` → `ReceiptOcrResult` (draft + warnings).
- **Provider**: registry; default `mock` (SIMULASI berlabel);
  `google-vision` aktif hanya dengan kredensial service account valid
  (`GOOGLE_APPLICATION_CREDENTIALS_JSON` atau `_FILE`); kredensial
  invalid → error eksplisit (bukan fallback diam-diam).
- **Prinsip**: OCR tidak pernah menulis DB — hanya draft untuk review.
  Draft Google Vision nyata saat ini berstatus unread + warning jujur
  (struktur otomatis via LLM belum ada).
- **UI**: `/assistant/nota` kini halaman scanner nyata
  (`nota-scanner.tsx`); draft provider nyata tetap unread sampai
  struktur otomatis via LLM tersedia.

## 11. Laporan

- **Status**: ✅ VERIFIED
- **File**: `src/app/(app)/laporan/page.tsx` +
  `src/lib/reports/{params,aggregate,data}.ts` +
  `src/components/reports/report-chart.tsx` +
  `src/app/api/reports/export/route.ts`.
- **Fitur**: preset periode (hari ini, 7 hari, 30 hari, bulan ini,
  bulan lalu, kustom `from`/`to` kalender Asia/Jakarta); ringkasan
  pemasukan, pengeluaran, laba/rugi bersih, jumlah transaksi; grafik
  harian (rentang ≤62 hari) atau bulanan; produk terlaris; rincian
  metode pembayaran; 15 transaksi terbaru; export CSV.
- **Aturan**: hanya `status='completed'` yang dihitung (R1); agregasi
  dibatasi `REPORT_MAX_ROWS=5000` — bila terpotong, UI menampilkan
  peringatan `truncated` (jujur, bukan angka parsial diam-diam).
- **Export**: `GET /api/reports/export?from=YYYY-MM-DD&to=YYYY-MM-DD`
  → CSV delimiter `;` (Excel id-ID), auth + business_id server-side.

## 12. Pesanan AI (Order Intelligence)

- **Status**: ✅ VERIFIED
- **File**: `src/app/(app)/pesanan/{page,order-capture,order-list,actions}.tsx/ts`
  + `src/app/api/assistant/orders/route.ts` +
  `src/lib/orders/{types,validate,confirm,view}.ts` +
  `src/lib/ai/{order-llm,order-mock}.ts` + migration `00008`.
- **Alur**: tempel pesan customer → `POST /api/assistant/orders` →
  parser AI/simulasi → `validateOrderDraft` → INSERT `orders` status
  `pending` → pengguna menekan **Konfirmasi** → server action membuat
  transaksi income `source='ai_order'` → order `confirmed` + tautan
  `transaction_id`. **Batalkan** hanya untuk order pending.
- **Idempotency ganda**: `request_id` UUID dari klien → unique index
  `orders_business_request_uidx` (replay tidak menggandakan order);
  konfirmasi memakai `request_id = order.id` pada transactions +
  guard `.eq("status","pending")` (konfirmasi ganda/race aman).
- **Keamanan**: business_id dari lookup server; `parsed_items` divalidasi
  ulang dari DB saat konfirmasi; total selalu dihitung server; rate
  limit scope `order` (10/menit + 200/hari); error berbahasa Indonesia.
- **Mode Simulasi**: `order-mock.ts` rule-based — item ambigu (jumlah +
  nominal tanpa penanda) DILEWATI dan dilaporkan, tidak dikarang.

## 13. Speech-to-Text & Unified AI Layer

- **Status**: ✅ VERIFIED (backend + API + UI recorder); provider nyata
  (Whisper) memerlukan `STT_API_KEY`.
- **File**: `src/app/api/assistant/stt/route.ts` (+ `route.test.ts`) +
  `src/lib/stt/{config,types,mock,whisper,registry}.ts` +
  `src/components/audio-recorder.tsx`.
- **STT**: `POST /api/assistant/stt` — wajib login (401) + rate limit
  scope `stt` 10/menit + 100/hari (429) — multipart `audio` ≤25MB
  (MP3/WAV/WebM) → Whisper v2 (`language=id`, memakai `STT_API_KEY`/
  `STT_PROVIDER=whisper`) atau mock simulasi → `{provider, simulation,
  text, warnings[]}`. Mock berlabel `[SIMULASI]` jujur.
- **Unified Layer** (`/api/assistant/process`): **dihapus** 2026-12-04
  (audit keamanan — tidak dipakai UI, risiko SSRF via header `Host`).
- **UI**: `AudioRecorder` (tombol mic → MediaRecorder browser → WebM →
  STT) dipasang di `/assistant` (input chat) dan `/transaksi/baru`
  (textarea catatan). Teks hasil transkrip mengisi field input —
  tetap melewati validasi & konfirmasi yang sama.
- **Catatan**: klien memanggil `/chat`, `/nota`, `/stt`, `/orders`
  langsung; masing-masing menegakkan auth + rate limit sendiri.

## 14. AI Business Insights

- **Status**: ◐ PARTIAL — insight rule-based (`src/lib/insight.ts`)
  tampil di dashboard dari data nyata; insight berbasis LLM belum ada.

## 15. Pengaturan Bisnis

- **Status**: ✅ VERIFIED
- **File**: `src/app/(app)/pengaturan/` + `actions.ts`
  (`updateBusinessAction`).
- **Fitur**: edit nama bisnis, kategori, deskripsi, product_type, phone;
  update phone di profiles; `revalidatePath` untuk refresh.
- **Ganti kata sandi** (2026-12-03): `changePasswordAction` — wajib kata
  sandi lama; setelah berhasil perangkat lain dikeluarkan. Tautan "Lupa
  kata sandi lama?" ke `/lupa-password`.
- **Akses**: menu profil toko di header → Keluar → dialog konfirmasi.

## 16. Fitur yang TIDAK Ada (belum diimplementasi)

- ❌ Integrasi WhatsApp Business API (pesan order masih ditempel manual).
- ❌ Inventory movement (stok masuk/keluar manual, histori pergerakan,
  notifikasi stok menipis, audit trail stok).
- ❌ Export PDF / export data non-laporan (CSV laporan sudah ada).
- ❌ Multi-user per bisnis / role-based access (owner-only).
- ❌ Refund parsial / edit isi transaksi via UI. (Void penuh SUDAH ada
  di detail transaksi — lihat §5. Order yang sudah confirmed tidak
  dibatalkan di `/pesanan`; batalkan transaksinya lewat void.)
- ❌ Kategori transaksi (pemasukan/pengeluaran) — tabel `transactions`
  tidak punya kolom kategori; kategori hanya ada di `businesses` dan
  `products`. Diminta 5/6 responden survei (`docs/USER_RESEARCH.md`).
- ❌ Pemisahan uang pribadi vs usaha (mis. jenis transaksi "prive").
- ❌ Halaman demo publik (`/demo` belum ada di kode).
