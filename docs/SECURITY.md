# SECURITY.md — Penilaian Keamanan Bizmate One

## Model Keamanan Inti

```mermaid
flowchart TB
    subgraph Layers["Pertahanan Berlapis"]
        L1["1. Middleware: session refresh + route guard"]
        L2["2. Server: auth.getUser() + business lookup"]
        L3["3. Validasi input server-side (semua actions/API)"]
        L4["4. RLS Postgres: isolasi per business_id"]
        L5["5. Rate limit + idempotency untuk operasi mahal"]
    end
    Browser --> L1 --> L2 --> L3 --> L4
    L3 --> L5
```

## Autentikasi & Otorisasi

- **Supabase Auth** email/password; `auth.getUser()` (validasi token ke
  server, bukan `getSession`) di setiap server component/action/route.
- **Middleware** `src/middleware.ts`: `updateSession` me-refresh token
  pada request ke rute terlindungi, `/login`, dan `/register`; halaman
  publik tidak menjalankan middleware. Matcher dijaga sinkron dengan
  `PROTECTED_PREFIXES` oleh `src/middleware.test.ts`.
- **Route guard**: `(app)/layout.tsx` me-redirect ke `/login` (tanpa
  user) dan `/onboarding` (tanpa business). API routes mengembalikan
  401 langsung.
- **1 user = 1 bisnis**; tidak ada role — owner memiliki segalanya.
- `safeInternalPath` mencegah open redirect pada parameter `next`.
- **Kata sandi**: ganti dari Pengaturan WAJIB kata sandi lama (dicek
  dengan client Supabase sementara tanpa cookie), lalu sesi perangkat
  lain dicabut. `/atur-ulang-password` hanya menerima sesi dari link
  email pemulihan (klaim JWT `amr` method `recovery` ≤30 menit, via
  `getClaims`) — sesi login biasa tidak bisa memakainya untuk melewati
  verifikasi kata sandi lama. Permintaan link reset dijawab seragam
  (tidak membocorkan email terdaftar). Kata sandi tidak pernah dicatat.

## Isolasi Data (Multi-tenancy)

- `business_id` **tidak pernah** diterima dari browser/URL — selalu
  `.from("businesses").select("id").eq("owner_id", user.id)` di server.
- **RLS** di semua tabel (lihat `docs/DATABASE_SCHEMA.md`):
  `is_business_owner()` / `is_conversation_owner()` sebagai
  `SECURITY DEFINER` helper.
- `transaction_items` punya `business_id` denormalized + composite FK +
  trigger validasi — item tidak bisa menyelinap ke bisnis lain.
- Percakapan AI: `conversationId` dari client diverifikasi
  `business_id`-nya di server; milik bisnis lain → percakapan baru
  dibuat (tidak membocorkan riwayat).
- Halaman detail transaksi: UUID valid + `business_id` filter; transaksi
  bisnis lain menghasilkan respons "tidak ditemukan" yang identik —
  tidak membocorkan eksistensi data.

## Validasi Input

- **Semua input divalidasi ulang di server** — browser validation hanya
  UX. Validator murni di `src/lib/*/validate.ts` +
  `src/lib/transactions/manual-validate.ts` + `src/lib/pos/validate.ts`.
- **Tidak percaya angka dari klien**: total dihitung server
  (`round2(quantity × unit_price)`), harga POS 100% dari DB via RPC.
- **Format angka Indonesia** dinormalisasi aman (NaN/Infinity ditolak).
- **Batas panjang** mengikuti CHECK constraint DB (title 160, notes
  500, dll).
- **File upload OCR**: ukuran ≤10MB, MIME allowlist, **magic bytes**
  otoritatif — Content-Type/nama file tidak dipercaya.
- **`request_id`** UUID wajib untuk semua mutasi yang bisa di-retry.

## Rate Limiting & Anti-Abuse

- `src/lib/rate-limit.ts`: Upstash Redis sliding-window.
  - `chat`: 10/menit + 200/hari per user.
  - `save`: 10/menit + 200/hari per user.
  - `order`: 10/menit + 200/hari per user (AI Order Intelligence).
  - `ocr`: 10/menit + 100/hari per user (`/api/assistant/nota`).
  - `password`: 5/10 menit + 20/hari — per user (ganti kata sandi) dan
    per email (minta link reset).
- **Tanpa konfigurasi = nonaktif**: tanpa `UPSTASH_*` env, rate limit
  nonaktif (dicatat `logRateLimitEvent` outcome `disabled`) — aplikasi
  tetap jalan untuk dev. Di produksi WAJIB dikonfigurasi.
- **Redis error saat runtime**: scope AI berbayar (`chat`, `order`,
  `ocr`, `stt`) **fail-closed** (429, `Retry-After` 30 dtk) agar biaya
  provider tidak tak terbatas; scope `save` & `password` fail-open.
  Pesan penolakan karena limiter error: "Layanan AI sedang sibuk…"
  (`rateLimitMessage`), bukan pesan kuota.
- Scope `stt`: 10/menit + 100/hari per user (route juga wajib login —
  middleware tidak menjaga `/api`, setiap API route cek sesi sendiri).
- `Retry-After` header pada 429.

## Idempotency (anti double-submit)

- Unique partial index `transactions_business_request_uidx` dan
  `orders_business_request_uidx` (pembuatan order AI).
- Konversi order → transaksi memakai `transactions.request_id =
  order.id` + guard status `pending` — konfirmasi ganda/race tidak
  menggandakan transaksi.
- Payload mismatch → 409/`PAYLOAD_MISMATCH` (mencegah request_id sama
  dipakai untuk data berbeda).
- RPC `create_sale` atomic: validasi→hitung→insert dalam satu
  transaksi DB; replay mengembalikan hasil lama.

## Secrets & Logging

- **Tidak ada secret di repo** — `.env.local` di-gitignore; hanya
  `.env.example` dengan placeholder.
- Variabel server-only tanpa `NEXT_PUBLIC_`: `LLM_API_KEY`,
  `UPSTASH_*`, `OCR_*`, `GOOGLE_*`, `NEXT_PUBLIC_APP_URL` (publik tapi
  bukan secret).
- **Logging tersanitasi** (`src/lib/server-log.ts`):
  - `logDbError` — hanya `code`+`message` error DB (field `details`/
    `hint` yang bisa memuat nilai baris TIDAK dibaca).
  - `logAppError` — nama+pesan exception tersanitasi.
  - `logLlmEvent` — reason/status/durasi/model saja; TIDAK PERNAH
    api key, Authorization, prompt, body, response.
  - `logRateLimitEvent` — scope/outcome/retry_after; TIDAK PERNAH
    user id/email/isi pesan.
  - Semua disanitasi (buang kontrol char/newline, potong 300 char)
    dan dibungkus try/catch agar logging tidak menggagalkan request.
- Kredensial Google divalidasi ketat; error tidak memuat isi kredensial.
- Google Vision error disaring ke `status`+`code` — tidak pernah
  `message`/`details` mentah (bisa memuat project ID/resource).

## AI Security

- Output LLM/OCR diperlakukan sebagai **data tak terpercaya**:
  schema validation (`validateTransaction`), total dihitung ulang,
  simpan hanya setelah konfirmasi user.
- Prompt injection: system prompt membatasi output ke JSON intent;
  tidak ada tool/function calling yang bisa mengeksekusi aksi — AI
  tidak bisa "memerintah" aplikasi menulis DB.
- Mode simulasi tidak pernah mengaku sebagai AI nyata.
- Isi gambar OCR tidak pernah dikirim ke browser/log.
- **Privasi `llm-vision`**: foto nota dikirim ke penyedia LLM (mis.
  Groq) untuk dibaca. Nota bisa memuat nama toko, nomor kartu sebagian,
  atau nama kasir. Gambar & transkripsi tidak disimpan di DB maupun log
  Bizmate; retensi di sisi penyedia mengikuti kebijakan penyedia —
  sebutkan di Kebijakan Privasi sebelum diaktifkan di produksi.
- Hasil model vision tidak pernah langsung berstatus "terbaca": angka &
  teks dicek silang ke transkripsi (`validateReceiptStructure`).

## Database Security

- RLS enabled di semua tabel; `anon`/`PUBLIC` di-revoke untuk tabel AI.
- `SECURITY DEFINER` functions memakai `set search_path = ''` (anti
  search_path hijack) dan `STABLE`.
- `create_sale` = `SECURITY INVOKER` — tetap tunduk RLS caller.
- Tidak ada `service_role` key di aplikasi.
- Migrasi transactional (`begin/commit`) + idempotent + fail-fast.

## Risiko & Rekomendasi (jujur)

| Area | Status | Catatan |
|---|---|---|
| Rate limit tanpa Redis | ⚠️ nonaktif | Aktif hanya bila `UPSTASH_*` diisi — di produksi WAJIB diisi. Redis error runtime: scope AI fail-closed |
| Transaksi non-POS bisa diubah/dihapus | ⚠️ by design | Policy 00006 hanya melindungi `source='pos'`; belum ada audit log perubahan |
| Tidak ada audit trail | ⚠️ gap | Tidak ada tabel audit untuk siapa-mengubah-apa (transaksi, produk) |
| File upload | ✅ baik | Magic bytes + size + MIME; belum ada antivirus scan (di luar scope) |
| Session | ✅ baik | httpOnly cookies via @supabase/ssr; middleware refresh |
| CSP/security headers | ⚠️ minimal | `next.config.ts` hanya `reactStrictMode` — pertimbangkan headers (CSP, X-Frame-Options) untuk produksi |
| Dependency | ✅ pinned | Versions di package.json; tidak ada `latest`/`*` |

## Checklist Keamanan untuk Perubahan Baru

- [ ] `business_id` dari server lookup, bukan input.
- [ ] Validasi server-side untuk semua field baru.
- [ ] Tidak ada secret/token di log atau response.
- [ ] Rate limit untuk operasi mahal baru (AI/OCR).
- [ ] Idempotency untuk mutasi yang bisa di-retry.
- [ ] RLS policy untuk tabel/kolom baru.
- [ ] Error ke user = pesan generik; detail ke `logDbError`.
- [ ] Output AI baru = intent → konfirmasi → simpan.
