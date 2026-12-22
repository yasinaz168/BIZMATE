# SYSTEM_DEPENDENCIES.md — Dependensi & Environment Variables

## Dependensi NPM (dari package.json)

### Dependencies (runtime)

| Paket | Versi | Fungsi |
|---|---|---|
| `next` | ^15.5.0 | Framework (App Router, RSC, API routes) |
| `react` / `react-dom` | ^19.1.0 | UI |
| `@supabase/ssr` | ^0.6.1 | Supabase client server/browser/middleware |
| `@supabase/supabase-js` | ^2.45.0 | Supabase client inti |
| `@upstash/ratelimit` | ^2.2.0 | Rate limiting sliding-window |
| `@upstash/redis` | ^1.40.0 | Redis client untuk rate limit |
| `recharts` | ^2.15.0 | Grafik dashboard (sales trend) |
| `lucide-react` | ^0.500.0 | Ikon |
| `@fontsource-variable/plus-jakarta-sans` | ^5.3.1 | File font yang di-host sendiri (via `next/font/local`) |
| `class-variance-authority` | ^0.7.1 | Varian komponen UI |
| `clsx` + `tailwind-merge` | ^2.1.1 / ^3.0.1 | `cn()` util |
| `tailwindcss-animate` | ^1.0.7 | Animasi Tailwind |
| `google-auth-library` | ^11.3.2 | Auth service account Google Vision |

### DevDependencies

| Paket | Versi | Fungsi |
|---|---|---|
| `typescript` | ^5.7.0 | Type checking |
| `tailwindcss` | ^3.4.17 | Styling |
| `eslint` + `eslint-config-next` | ^9 / ^15.5.0 | Lint |
| `vitest` | ^5.0.5 | Unit test |
| `@types/*` | — | Tipe Node/React |

Tidak ada dependency untuk: state management global, form library,
test E2E (Playwright/Cypress), ORM (Supabase-js langsung), image
processing server-side (foto dikecilkan di browser via canvas sebelum
upload ke `/api/assistant/nota`).

## Layanan Eksternal

| Layanan | Kapan Dipakai | Keterangan |
|---|---|---|
| **Supabase** | Selalu | Auth + PostgreSQL + RLS + RPC. Wajib. |
| **LLM API** (OpenAI-compatible) | AI chat, order, OCR `llm-vision` | Opsional — tanpa key → Mode Simulasi. OCR butuh model yang mendukung gambar. |
| **Google Cloud Vision** | OCR provider `google-vision` | Opsional — butuh service account + billing. |
| **Upstash Redis** | Rate limiting | Opsional untuk dev — tanpa → nonaktif. WAJIB di produksi. Error runtime → scope AI fail-closed. |
| **Vercel** | Hosting | Deployment + env vars + logs. |

## Environment Variables

### Publik (aman di browser, prefix `NEXT_PUBLIC_`)

| Var | Wajib | Fungsi |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | ✅ | URL project Supabase |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | ✅ | publishable/anon key (fallback nama lama: `NEXT_PUBLIC_SUPABASE_ANON_KEY`) |
| `NEXT_PUBLIC_APP_URL` | opsional | Origin fallback untuk redirect auth |

### Server-only (JANGAN pakai `NEXT_PUBLIC_`)

| Var | Wajib | Fungsi |
|---|---|---|
| `LLM_API_KEY` | opsional | API key LLM — kosong = Mode Simulasi |
| `LLM_API_BASE_URL` | opsional | default `https://api.openai.com/v1` |
| `LLM_MODEL` | opsional | default `gpt-4o-mini` |
| `UPSTASH_REDIS_REST_URL` | opsional | Redis REST URL |
| `UPSTASH_REDIS_REST_TOKEN` | opsional | Redis REST token |
| `OCR_PROVIDER` | opsional | `mock` (default) / `llm-vision` / `google-vision` |
| `OCR_VISION_MODEL` | opsional | model vision untuk `llm-vision` (default `qwen/qwen3.8-27b`) |
| `OCR_API_KEY` | opsional | key provider OCR generik |
| `OCR_API_BASE_URL` | opsional | endpoint provider OCR |
| `GOOGLE_APPLICATION_CREDENTIALS_JSON` | opsional | isi JSON service account |
| `GOOGLE_APPLICATION_CREDENTIALS` | opsional | path file key JSON |
| `GOOGLE_CLOUD_PROJECT` | opsional | project ID Google |
| `GOOGLE_VISION_LOCATION` | opsional | lokasi/region Vision |

## Integrasi Antar Komponen

```mermaid
flowchart LR
    subgraph App["Next.js App"]
        MW[middleware] --> Pages[Pages]
        Pages --> SA[Server Actions]
        Pages --> API[API Routes]
        SA --> Lib[src/lib]
        API --> Lib
    end
    Lib --> SB[(Supabase)]
    Lib --> LLM[LLM API]
    Lib --> OCR[OCR Provider]
    API --> RL[(Upstash)]
```

- **Supabase clients** (`src/lib/supabase/`):
  - `client.ts` → browser (`createBrowserClient`)
  - `server.ts` → server components/actions (`createServerClient` + cookies)
  - `middleware.ts` → session refresh
  - `config.ts` → baca env, `isSupabaseConfigured()` guard
- **AI** (`src/lib/ai/`): `config` → `llm` (provider) / `mock-parser`
  (simulasi) → `validate` → `types`; `save-idempotency` untuk replay.
- **OCR** (`src/lib/ocr/`): `config` → `provider`/`registry` →
  `mock`/`google-vision` → `structure` → `types`; `image-validate`
  untuk upload; `register` untuk wiring server.
- **POS** (`src/lib/pos/`): `cart` (UI murni) + `validate` (checkout)
  + `actions` (server) → RPC `create_sale`.
- **Transaksi** (`src/lib/transactions/`): `filters` (query plan),
  `view`/`detail` (pemetaan baris), `manual-validate`, `title`.
- **Util** (`src/lib/`): `time` (Jakarta), `format` (IDR),
  `utils` (`cn`, `safeInternalPath`), `rate-limit`, `server-log`,
  `auth-errors`, `insight`, `dashboard-data`.
