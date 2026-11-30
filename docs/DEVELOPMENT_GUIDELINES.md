# DEVELOPMENT_GUIDELINES.md — Panduan Pengembangan Bizmate One

## Setup Lokal

```bash
npm install
cp .env.example .env.local   # isi nilai nyata (lihat DEPLOYMENT_GUIDE.md)
npm run dev                  # http://localhost:3000
```

Perintah:

| Perintah | Fungsi |
|---|---|
| `npm run dev` | Dev server (Turbopack) |
| `npm run build` | Production build — WAJIB hijau sebelum deploy |
| `npm run start` | Jalankan hasil build |
| `npm run lint` | ESLint (next/core-web-vitals + typescript) |
| `npm test` | Vitest run (unit test colocated) |

## Struktur yang Harus Diikuti

```
src/
├── app/                  # Routes (App Router)
│   ├── (marketing)/      # Publik
│   ├── (auth)/           # login/register + actions.ts
│   ├── (app)/            # Protected: layout + pages + actions.ts
│   ├── (legal)/          # privacy/terms/cookies
│   ├── api/assistant/    # chat, save, nota
│   ├── auth/callback/    # OAuth/email confirm
│   └── onboarding/       # setup bisnis
├── components/
│   ├── ui/               # primitives (button, input, card, dst.)
│   ├── layout/           # app-shell, sidebar, header, mobile-drawer
│   ├── auth/             # form login/register
│   ├── dashboard/        # stat-card, sales-chart, dst.
│   ├── assistant/        # chat.tsx, conversation-list, composer
│   ├── produk/           # product-form, product-catalog
│   └── landing/          # komponen marketing
├── lib/                  # logika murni & server helpers
│   ├── ai/  ocr/  pos/  products/  transactions/
│   ├── supabase/         # client (browser), server, middleware, config
│   ├── time.ts format.ts utils.ts insight.ts dashboard-data.ts
│   ├── rate-limit.ts server-log.ts auth-errors.ts
└── types/index.ts        # tipe bersama (Product, Transaction, dst.)
```

## Konvensi Kode

- **TypeScript strict** — jangan `any` kecuali barrier `unknown` yang
  disengaja (lihat pola `ChainDigest` di `lib/transactions/filters.ts`
  untuk menghindari TS2589).
- **Server vs client**: default Server Component; tambahkan
  `"use client"` hanya bila perlu state/effect/event. Data fetching
  server-side lewat `createClient()` dari `lib/supabase/server`.
- **Actions**: `"use server"` di `actions.ts` per route; signature
  `(prevState, formData)` untuk form, objek untuk client calls.
- **Validasi**: fungsi murni di `src/lib/**` — dapat diuji Vitest tanpa
  React/Supabase. Server action memanggil validator lalu insert.
- **Pesan error**: Bahasa Indonesia, generik untuk user; detail teknis
  ke `logDbError`/`logAppError` — JANGAN `console.error` mentah dengan
  objek error DB (bisa memuat `details` baris).
- **Komentar**: blok `===…===` untuk keputusan keamanan/penting;
  jelaskan "mengapa", bukan "apa".
- **Gaya UI**: Tailwind + `cn()` (`lib/utils.ts`); warna semantic
  (`primary`, `income`, `expense`, `muted-foreground`, dst. — lihat
  `tailwind.config.ts`); komponen baru di `components/ui/` meniru gaya
  shadcn yang ada.
- **Format angka**: `formatIDR`/`formatIDRCompact` (`lib/format.ts`);
  tanggal via `lib/time.ts` (Asia/Jakarta) — jangan `new Date()`
  langsung untuk logika bisnis.
- **Tidak ada `dangerouslySetInnerHTML`** di kode saat ini — jaga
  pola itu (semua output AI dirender sebagai teks/React nodes).

## Pola yang Wajib Diikuti

### Menambah halaman terproteksi

1. Buat `src/app/(app)/<fitur>/page.tsx` (server component).
2. `auth.getUser()` → `businesses` lookup → redirect bila perlu.
3. Query data dengan `.eq("business_id", business.id)`.
4. Tambahkan nav item di `components/layout/app-sidebar.tsx` +
   `mobile-drawer.tsx`.
5. Error DB → `logDbError` + UI error state.

### Menambah server action mutasi

1. Validasi input via fungsi murni di `src/lib/`.
2. `auth.getUser()` + business lookup.
3. Cek idempotency (`request_id`) untuk operasi retry-able.
4. Insert/update dengan `business_id` server.
5. Error → pesan generik; sukses → `revalidatePath`/return state.

### Menambah API route

1. `auth.getUser()` → 401.
2. (Bila menyentuh data bisnis) lookup business → 409 bila belum ada.
3. Rate limit untuk operasi mahal (`checkRateLimit`).
4. Validasi body ketat; jangan percaya field apapun.
5. Error → status code tepat + pesan aman.

### Menambah tabel/kolom DB

1. File migration baru `supabase/migrations/NNNNN_nama.sql` —
   `begin; … commit;`, idempotent, fail-fast prasyarat.
2. RLS policy + least-privilege GRANT.
3. Update `docs/DATABASE_SCHEMA.md` + `docs/CHANGELOG.md`.
4. Jalankan manual di Supabase SQL Editor **setelah** migration
   sebelumnya (urutan penting).

## Testing

- Framework **Vitest**; test colocated `*.test.ts`.
- `src/test/mock-supabase.ts` untuk mock client (chain `.from().select()
  .eq()…` mengembalikan `QueryResult` berurutan).
- Tulis test untuk: validator, helper murni, kontrak source route
  (beberapa test membaca file sumber untuk menjaga invariant —
  pertahankan pola itu untuk aturan keamanan).
- Jalankan `npm test` sebelum menganggap selesai; `npm run build`
  untuk memastikan tidak ada error type/compile.

## Hal yang Jangan Dilakukan

- Jangan menambah dependency tanpa kebutuhan nyata.
- Jangan pakai `service_role` key.
- Jangan percaya `business_id`, harga, total, atau status apapun dari
  client.
- Jangan menulis secret ke file yang ter-commit.
- Jangan `parseInt` untuk nominal (bisa desimal) — pakai `Number()`.
- Jangan mengubah format migration lama yang sudah dijalankan.
- Jangan klaim fitur bekerja tanpa test/verifikasi.
