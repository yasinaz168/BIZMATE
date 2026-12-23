# DEPLOYMENT_GUIDE.md — Setup, Migration & Deploy Bizmate One

## Prasyarat

- Node.js LTS (Next.js 15), npm.
- Akun Supabase (project PostgreSQL), opsional: Upstash Redis,
  LLM API key, Google Cloud Vision credentials.
- Akun Vercel untuk hosting.

## 1. Setup Lokal

```bash
git clone https://github.com/yasinaz168/BIZMATE.git
cd BIZMATE
npm install
cp .env.example .env.local
```

Isi `.env.local` (lihat `docs/SYSTEM_DEPENDENCIES.md` untuk detail):

```env
NEXT_PUBLIC_SUPABASE_URL=https://<project>.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
# Opsional:
# LLM_API_KEY=...            → tanpa ini: Mode Simulasi (jujur)
# UPSTASH_REDIS_REST_URL/TOKEN → rate limiting aktif
# OCR_PROVIDER=google-vision + GOOGLE_APPLICATION_CREDENTIALS_JSON=...
```

Jalankan `npm run dev` → http://localhost:3000.

## 2. Database — Supabase Migrations

**PENTING**: Migration dijalankan MANUAL via Supabase SQL Editor,
berurutan, satu per satu. Bukan `supabase db push`.

1. Buka Supabase Dashboard → project → **SQL Editor**.
2. Jalankan berurutan:
   - `supabase/migrations/00001_core_schema.sql`
   - `00002_transaction_items_security.sql`
   - `00003_security_hardening.sql`
   - `00004_grant_products_permissions.sql`
   - `00005_pos_setup.sql`
   - `00006_transaction_mutation_setup.sql`
   - `00007_conversation_management.sql`
   - `00008_orders_ai_order.sql`
3. Verifikasi: tabel `profiles, businesses, products, transactions,
   transaction_items, ai_conversations, ai_messages, orders` ada; RPC
   `create_sale` ada; RLS enabled.
4. **Redirect URLs**: Authentication → URL Configuration → tambahkan
   `http://localhost:3000/auth/callback` dan
   `https://bizmate-one.vercel.app/auth/callback`.

> Catatan: migration bersifat idempotent & fail-fast — aman dijalankan
> ulang, tetapi tetap berurutan. Backup/snapshot sebelum migration di
> produksi.

## 3. Deploy ke Vercel

Sudah ter-link (`vercel link` → project `bizmate`).

Function berjalan di Singapura (`sin1`, diatur di `vercel.json`) agar dekat
dengan database Supabase (`ap-southeast-1`). Bila region database pindah,
ubah juga `vercel.json`.

```bash
# Deploy preview
vercel

# Deploy production
vercel --prod
```

Atau hubungkan GitHub repo → Vercel auto-deploy tiap push ke `main`.

### Environment Variables di Vercel

Set di Project → Settings → Environment Variables (Production):

| Var | Wajib | Keterangan |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | ✅ | URL project Supabase |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | ✅ | publishable/anon key |
| `LLM_API_KEY` | opsional | tanpa → Mode Simulasi |
| `LLM_API_BASE_URL` / `LLM_MODEL` | opsional | default OpenAI/gpt-4o-mini |
| `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` | disarankan | rate limiting |
| `OCR_PROVIDER` + `GOOGLE_*` | opsional | OCR Google Vision |

> `NEXT_PUBLIC_*` di-inline ke bundle browser — hanya untuk nilai yang
> memang publik (Supabase URL + publishable key). Jangan taruh secret
> dengan prefix ini.

### Verifikasi Pasca-Deploy

1. Buka https://bizmate-one.vercel.app/ → landing page tampil.
2. Register → cek email (bila confirm ON) → login → `/onboarding`.
3. Buat bisnis → dashboard → tambah produk → coba kasir → cek
   transaksi muncul.
4. Cek `/assistant` → kirim pesan → mode simulasi/LLM merespons.
5. `vercel logs` atau dashboard → tidak ada error `[db-error]`.

## 4. Rollback

- **Vercel**: Promotions → promote deployment sebelumnya, atau
  `git revert` + push.
- **Database**: migration tidak otomatis rollback — restore dari
  snapshot Supabase. Migration dirancang idempotent & additive
  (kecuali 00002–00006 yang menambah constraint/policy — baca file
  masing-masing sebelum rollback skema).

## 5. Checklist Production Readiness

- [ ] Semua 8 migration sudah dijalankan & terverifikasi.
- [ ] `NEXT_PUBLIC_SUPABASE_*` benar di Vercel Production.
- [ ] Redirect URLs Supabase memuat domain produksi.
- [ ] `UPSTASH_*` diisi (rate limit aktif).
- [ ] `LLM_API_KEY` diisi (AI nyata) atau dokumentasikan Mode Simulasi.
- [ ] `npm run build` hijau; `npm test` hijau.
- [ ] Tidak ada secret di repo (`git log -p | grep -i key` dsb).
- [ ] Halaman legal (/privacy, /terms, /cookies) tampil.
