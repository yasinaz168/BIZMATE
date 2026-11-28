# CHANGELOG.md — Riwayat Perubahan Bizmate One

Format: tanggal — deskripsi. Terbaru di atas.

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
