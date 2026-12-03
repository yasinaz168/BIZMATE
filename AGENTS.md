# AGENTS.md — BIZMATE ONE

Dokumen instruksi utama untuk setiap AI coding agent yang bekerja pada
repository ini. Baca file ini PERTAMA sebelum melakukan perubahan apa pun.

---

## 1. Apa itu Bizmate One

**Bizmate One** adalah aplikasi SaaS berbasis AI untuk membantu UMKM
Indonesia (home-based food, retail kecil, produsen lokal, bisnis yang
mencatat via WhatsApp/manual) mengelola operasional bisnis dengan lebih
mudah: mencatat transaksi, mengelola produk & stok, kasir POS, dan AI
assistant untuk pencatatan transaksi dalam Bahasa Indonesia.

- Tagline: *"Run Your Business. Let AI Handle the Rest."*
- Bahasa UI: **Indonesia** (natural, informal-friendly untuk non-teknis).
- Produksi saat ini: https://bizmate-one.vercel.app/
- Repository: https://github.com/yasinaz168/BIZMATE

## 2. Tujuan Produk

Mengurangi beban administratif pemilik UMKM agar mereka bisa fokus pada
produksi, pelanggan, dan penjualan. Semua fitur harus:

- Mudah dipakai oleh pengguna non-teknis (Bahasa Indonesia, mobile-first).
- Jujur secara data — tidak pernah mengarang statistik atau menandai
  simulasi sebagai hasil nyata.
- Aman — isolasi data per bisnis ditegakkan di database (RLS).

## 3. Tech Stack (terverifikasi dari package.json & kode)

| Kategori | Teknologi | Versi |
|---|---|---|
| Framework | Next.js (App Router) + React | ^15.5.0 / ^19.1.0 |
| Bahasa | TypeScript | ^5.7.0 |
| Styling | Tailwind CSS + tailwindcss-animate | ^3.4.17 |
| UI | Komponen custom bergaya shadcn/ui (di `src/components/ui/`) | — |
| Auth & DB | Supabase (@supabase/ssr + supabase-js) | ^0.6.1 / ^2.45.0 |
| Grafik | Recharts | ^2.15.0 |
| Icon | lucide-react | ^0.500.0 |
| Rate limit | @upstash/ratelimit + @upstash/redis | ^2.2.0 / ^1.40.0 |
| OCR Google | google-auth-library | ^11.3.2 |
| Testing | Vitest | ^5.0.5 |

## 4. Arsitektur Ringkas

- **App Router** dengan route groups: `(marketing)`, `(auth)`,
  `(app)` (protected), `(legal)`, plus `api/`, `auth/callback/`,
  `onboarding/`.
- **Server Components** untuk fetch data; **Server Actions** (`"use server"`)
  untuk mutasi; **API Routes** untuk AI chat, save transaksi, dan OCR.
- **Middleware** (`src/middleware.ts`) me-refresh session Supabase dan
  menjaga protected routes.
- **Supabase** = satu-satunya database (PostgreSQL + RLS). Tidak ada
  service-role key di aplikasi — semua operasi lewat publishable key + RLS.
- **AI** = LLM kompatibel OpenAI (`/chat/completions`) dipanggil dari
  server; fallback ke "Mode Simulasi" (rule-based parser) bila
  `LLM_API_KEY` kosong atau provider gagal. Semua hasil AI adalah
  *intent* yang WAJIB dikonfirmasi pengguna sebelum disimpan.
- **OCR** = provider abstraction (`src/lib/ocr/`); default Mock OCR
  berlabel SIMULASI; Google Cloud Vision tersedia sebagai provider nyata
  (server-only kredensial).

## 5. Di mana dokumentasi teknis disimpan

Semua dokumentasi ada di `docs/`:

| File | Isi |
|---|---|
| `docs/PROJECT_CONTEXT.md` | Konteks produk, roadmap, status fitur |
| `docs/SYSTEM_ARCHITECTURE.md` | Arsitektur + diagram Mermaid |
| `docs/DATABASE_SCHEMA.md` | Skema tabel, RLS, fungsi, trigger (dari migrations) |
| `docs/FEATURES_DOCUMENTATION.md` | Inventaris fitur + status verifikasi |
| `docs/BUSINESS_LOGIC.md` | Aturan bisnis & perhitungan |
| `docs/API_DOCUMENTATION.md` | API routes & server actions |
| `docs/AI_INTEGRATION.md` | LLM + OCR integration detail |
| `docs/SECURITY.md` | Model keamanan, RLS, secrets, threat notes |
| `docs/DEVELOPMENT_GUIDELINES.md` | Konvensi kode, pola actions, testing |
| `docs/DEPLOYMENT_GUIDE.md` | Setup lokal, Supabase migrations, Vercel |
| `docs/SYSTEM_DEPENDENCIES.md` | Dependensi eksternal & env vars |
| `docs/KNOWN_LIMITATIONS.md` | Keterbatasan & utang teknis |
| `docs/CHANGELOG.md` | Riwayat perubahan penting |
| `docs/USER_RESEARCH.md` | Ringkasan anonim riset/survei pengguna + implikasi prioritas |

## 6. Cara menginspeksi fungsionalitas yang ada

Sebelum mengubah sesuatu:

1. Baca dokumentasi terkait di `docs/`.
2. Baca implementasi aktual — jangan percaya UI saja. Verifikasi:
   - Page (`src/app/**/page.tsx`) → data dari mana, guard apa.
   - Actions (`src/app/**/actions.ts`) → validasi server, business_id
     dari lookup `businesses.owner_id = auth.uid()`.
   - API routes (`src/app/api/**`) → auth, rate limit, validasi ulang.
   - Lib murni (`src/lib/**`) → aturan bisnis yang bisa diuji.
3. Cek test terkait (`*.test.ts` di sebelah file yang sama).
4. Cek migration SQL terkait bila menyentuh database.

## 7. Cara memodifikasi kode dengan aman

- **`business_id` TIDAK PERNAH dari browser.** Selalu lookup via
  `businesses.owner_id = user.id` di server, lalu filter `.eq("business_id", …)`
  di samping RLS (lapisan ganda).
- **Validasi input selalu di server.** Browser validation hanya UX.
- **Total/harga tidak pernah dipercaya dari klien** — dihitung server
  (`validateTransaction`, `validateCheckout`, RPC `create_sale`).
- **Idempotency wajib** untuk mutasi yang bisa di-retry: `request_id`
  (UUID dari klien, server tidak membuat) + unique partial index
  `transactions_business_request_uidx` (migration 00005).
- **Pola server action**: `(prevState, formData)` untuk `useActionState`,
  `auth.getUser()` (bukan `getSession`), pesan error Bahasa Indonesia
  TANPA detail internal DB — detail ke `logDbError`/`logAppError`
  (`src/lib/server-log.ts`).
- Ikuti gaya kode yang ada: komentar blok `===…===` untuk penjelasan
  keputusan keamanan, fungsi kecil murni di `src/lib/`, error message
  Bahasa Indonesia.
- Jangan menambah dependency tanpa alasan; jangan pakai `service_role`.

## 8. Perubahan database

- Semua perubahan skema lewat file baru di `supabase/migrations/` dengan
  nomor urut berikutnya (format `NNNNN_nama.sql`), dijalankan manual di
  Supabase SQL Editor **secara berurutan** — BUKAN `supabase db push`.
- Setiap migration wajib: `begin; … commit;` (rollback bersih),
  idempotent (`if not exists` / `drop … if exists` / `create or replace`),
  dan pemeriksaan prasyarat fail-fast (pola migration 00003).
- RLS wajib aktif untuk tabel baru; least-privilege `GRANT` ke
  `authenticated` saja (lihat 00004, 00005, 00007 untuk polanya).
- Backup/snapshot database sebelum menjalankan migration di produksi.

## 9. Testing

- Framework: **Vitest** (`npm test` → `vitest run`).
- Test colocated: `*.test.ts` di samping file yang diuji.
- `src/test/mock-supabase.ts` = mock Supabase client untuk unit test
  route/actions.
- Tulis test untuk: validator, logika murni, kontrak source API
  (beberapa test membaca file sumber untuk menjaga invariant).
- Jangan klaim fitur bekerja tanpa test/verifikasi aktual.

## 10. Keamanan — aturan wajib

- Jangan pernah menaruh secret/API key di source code atau
  `.env.local` yang ter-commit (`.env.local` sudah di-gitignore).
- Variabel server-only TIDAK boleh diawali `NEXT_PUBLIC_`
  (LLM_API_KEY, OCR_*, GOOGLE_*).
- Jangan pernah log: API key, token, isi pesan pengguna, isi gambar,
  kredensial — gunakan `logDbError`/`logAppError`/`logLlmEvent`/
  `logRateLimitEvent` yang sudah tersanitasi.
- AI output adalah data tak terpercaya → selalu `validateTransaction` /
  schema validation; simpan hanya setelah konfirmasi pengguna.
- Rate limiting wajib untuk operasi AI mahal (`src/lib/rate-limit.ts`).
- Detail lengkap: `docs/SECURITY.md`.

## 11. Update dokumentasi

Setiap perubahan arsitektur/fitur/DB yang signifikan WAJIB memperbarui
dokumen terkait di `docs/` (minimal `CHANGELOG.md` + dokumen domain).
Jika kode dan dokumentasi bertentangan, verifikasi kode sebagai sumber
kebenaran, lalu perbaiki dokumentasi.

## 12. Workflow sesi baru (wajib)

1. Baca `AGENTS.md` (file ini).
2. Baca dokumen `docs/` yang relevan dengan tugas.
3. Inspeksi implementasi aktual sebelum mengubah.
4. Identifikasi dependensi & efek samping.
5. Susun rencana → implementasi hanya yang disetujui.
6. Jalankan test (`npm test`) dan/atau build (`npm run build`).
7. Perbarui dokumentasi.
8. Laporkan semua modifikasi + verifikasi.
