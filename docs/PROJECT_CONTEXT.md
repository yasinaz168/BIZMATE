# PROJECT_CONTEXT.md — Konteks Proyek Bizmate One

## Identitas

- **Nama**: Bizmate One (app dir sering disebut "BIZMATE-main" dari zip)
- **Versi dokumentasi**: sesuai kode saat ini (commit `85ad57d`)
- **Tagline**: *"Run Your Business. Let AI Handle the Rest."*
- **Target user**: Pemilik UMKM Indonesia non-teknis; primary language
  Indonesia; mobile-first.
- **Produksi**: https://bizmate-one.vercel.app/ (Vercel project `bizmate`,
  linked via `vercel link`; env Supabase sudah di-set di Vercel Production).

## Masalah yang Dipecahkan

UMKM mencatat transaksi manual (buku/kertas/Excel/chat), tidak tahu
penjualan/biaya harian, dan tidak punya waktu untuk administrasi. Bizmate
One menyediakan catatan transaksi berbasis AI (chat Bahasa Indonesia,
pemindaian nota via OCR, input manual, kasir POS) dengan dashboard &
laporan, semuanya terisolasi per bisnis via RLS.

## Status Fitur (per kode saat ini)

Status: ✅ VERIFIED (kode+test ada) · ◐ PARTIAL · ⏳ UI_ONLY/coming soon · ❌ NOT_IMPLEMENTED

| Fitur | Status | Catatan |
|---|---|---|
| Auth email/password + session middleware | ✅ | Supabase Auth; email confirm opsional via `emailRedirectTo` |
| Onboarding bisnis (1 user = 1 bisnis) | ✅ | `onboarding/actions.ts` → profiles + businesses |
| Dashboard (stat, chart 14 hari, top produk, transaksi terbaru, insight) | ✅ | `dashboard-data.ts` + `insight.ts` (rule-based) |
| Transaksi: list, filter, search, pagination, summary | ✅ | `src/lib/transactions/*` (P5.4.2) |
| Transaksi: detail + item POS | ✅ | `transactions/detail.ts` (P5.4.3) |
| Transaksi: input manual | ✅ | `transaksi/baru/` + `manual-validate.ts` (P5.4.4) |
| Produk: katalog CRUD + toggle aktif | ✅ | `produk/` + `lib/products/*` |
| Kasir / POS checkout multi-item | ✅ | `kasir/` + RPC `create_sale` (migration 00005) |
| AI Chat Assistant (transaksi via chat) | ✅ | `/api/assistant/chat` + `/save`; preview→konfirmasi→simpan |
| Transaksi: void + struk digital, diskon & HPP di kasir | ✅ | RPC `void_sale` + `/struk/[id]` (migration 00010) |
| AI Receipt Scanner (OCR) | ◐ | Provider `llm-vision` (Groq) menyusun draft terstruktur + cek silang anti-karangan; kode & test ✅, belum diuji dengan foto nota nyata di produksi |
| Laporan (preset periode, grafik, top produk, export CSV) | ✅ | `/laporan` + `lib/reports/*` + `/api/reports/export` |
| AI Business Insights (LLM) | ◐ | Insight rule-based sudah jalan; insight LLM belum diimplementasi |
| Order Intelligence (pesan customer → order → konfirmasi → transaksi) | ✅ | `/pesanan` + tabel `orders` (00008) + `/api/assistant/orders`; konfirmasi → transaksi `source='ai_order'` |
| Inventory masuk/keluar & notifikasi stok menipis | ❌ | Stok hanya terpotong via `create_sale`; tidak ada kartu stok |
| WhatsApp Business API | ❌ | Di luar scope saat ini |

## Validasi Pengguna

Survei kebutuhan IRIS (6 UMKM, Kutai Timur, Des 2026) — ringkasan &
prioritas di `docs/USER_RESEARCH.md`. Kebutuhan teratas: foto nota (6/6),
catat via chat (5/6), kategori otomatis (5/6); kekhawatiran utama:
keamanan data (3/6).

## Roadmap Historis (dari README.md)

- Tahap 1 ✅ Auth Supabase · Tahap 2 ✅ Dashboard nyata · Tahap 3 ✅ CRUD
  transaksi (manual) · Tahap 4 ✅ AI Chat → transaksi · Tahap 5 ✅ Produk +
  POS (P5.1–P5.4.4) · Tahap 6 (OCR nyata & laporan) dan Tahap 7 (insight
  lanjutan) sebagian berjalan; Tahap 8 (testing) in-progress.

## Kepemilikan & Multi-tenancy

Model: **1 user = 1 business** (`businesses.owner_id` UNIQUE).
`business_id` selalu diperoleh server-side; RLS + helper
`is_business_owner()` menjaga isolasi. Detail: `docs/DATABASE_SCHEMA.md`,
`docs/SECURITY.md`.
