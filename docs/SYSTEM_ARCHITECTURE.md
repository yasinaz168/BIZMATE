# SYSTEM_ARCHITECTURE.md — Arsitektur Bizmate One

## Gambaran Umum

Next.js 15 App Router (React 19, TypeScript) di Vercel. Satu-satunya
persistence adalah Supabase (PostgreSQL + Auth + RLS). Tidak ada backend
terpisah — semua logika server hidup di Server Components, Server Actions,
dan Route Handlers.

## Diagram Arsitektur

```mermaid
flowchart TB
    subgraph Client["Browser (mobile-first)"]
        UI["React UI<br/>(client components)"]
    end

    subgraph Next["Next.js App (Vercel)"]
        MW["middleware.ts<br/>session refresh + guard"]
        Pages["Server Components<br/>src/app/(app)/*/page.tsx"]
        Actions["Server Actions<br/>src/app/**/actions.ts"]
        API["API Routes<br/>/api/assistant/chat|save|nota|orders|stt|process<br/>/api/reports/export"]
        Lib["src/lib/*<br/>validasi, AI, OCR, queries"]
    end

    subgraph Supabase["Supabase Project"]
        AUTH["Auth (email/password)"]
        DB[("PostgreSQL<br/>8 tabel + RLS + RPC create_sale/void_sale")]
    end

    subgraph External["External Services"]
        LLM["LLM API<br/>(OpenAI-compatible)<br/>opsional"]
        OCRP["OCR Provider<br/>mock / Google Vision<br/>opsional"]
        RL["Upstash Redis<br/>rate limiting (opsional)"]
    end

    UI -->|HTTPS| MW --> Pages
    Pages --> Lib --> DB
    UI -->|Server Action| Actions --> Lib --> DB
    UI -->|fetch POST| API --> Lib
    Lib -->|JIT user session| AUTH
    Lib -->|structured JSON| LLM
    Lib -->|image bytes| OCRP
    API -->|rate limit| RL
```

## Route Groups

| Group | Path | Akses |
|---|---|---|
| `(marketing)` | `/` (landing satu halaman; `/fitur`, `/harga`, `/demo` dll. BELUM ada) | Publik |
| `(auth)` | `/login`, `/register` | Publik (form auth) |
| `(app)` | `/dashboard`, `/transaksi[/baru|/[id]]`, `/kasir`, `/pesanan`, `/assistant[/nota]`, `/produk`, `/laporan[/export]`, `/pengaturan` | Wajib login + punya business |
| `(legal)` | `/kebijakan-privasi`, `/ketentuan-layanan` | Publik |
| `struk/[id]` | `/struk/[id]` (struk digital siap cetak) | Wajib login + transaksi milik bisnis |
| `api/assistant/*` | POST `chat`, `save`, `nota`, `nota-save`, `orders`, `stt`, `process` | Wajib login (cek `auth.getUser()`) |
| `api/reports/export` | GET CSV laporan | Wajib login |
| `auth/callback` | OAuth/email confirmation | Publik |
| `onboarding` | `/onboarding` | Wajib login, tanpa business |

## Alur Data Khas

### 1. Halaman terproteksi (mis. `/transaksi`)

```mermaid
sequenceDiagram
    participant B as Browser
    participant MW as middleware.ts
    participant P as page.tsx (Server)
    participant S as Supabase
    B->>MW: GET /transaksi
    MW->>S: getUser() + setAll(cookies)
    MW->>B: lanjut (session fresh)
    P->>S: auth.getUser()
    P->>S: businesses.select(id).eq(owner_id, user.id)
    P->>S: transactions.select(...).eq(business_id).filters...
    P->>B: HTML + data (RSC payload)
```

Catatan: `business_id` SELALU dari lookup `businesses.owner_id`,
bukan parameter URL. RLS di DB adalah lapisan kedua.

### 2. AI Chat → Simpan Transaksi

```mermaid
sequenceDiagram
    participant U as User
    participant C as chat.tsx (client)
    participant API as /api/assistant/chat
    participant LLM as LLM / mock-parser
    participant DB as Supabase
    U->>C: ketik pesan
    C->>API: POST {message, conversationId?}
    API->>DB: user? → business? → conversation? (milik bisnis?)
    API->>DB: insert ai_messages (user)
    API->>LLM: runAssistant(history14, businessName)
    LLM-->>API: {reply, action_type, transaction?}
    API->>DB: insert ai_messages (assistant + structured_data)
    API-->>C: {reply, conversationId, transaction?}
    C->>U: tampilkan preview (bisa diedit)
    U->>C: konfirmasi "Simpan"
    C->>API2: POST /api/assistant/save {conversationId, transaction, request_id}
    API2->>DB: cek idempotency request_id → insert transactions (source='ai_chat')
    API2-->>C: {saved:true, transaction_id}
```

AI TIDAK PERNAH menulis ke `transactions` — hanya menghasilkan intent;
simpan terjadi lewat endpoint terpisah setelah konfirmasi user.

### 3. POS Checkout

```mermaid
sequenceDiagram
    participant U as Kasir (PosClient)
    participant A as createSaleAction (server)
    participant DB as RPC create_sale
    U->>A: {request_id, payment_method, items:[{product_id,quantity}], notes}
    A->>A: auth.getUser → business lookup → validateCheckout
    A->>DB: supabase.rpc("create_sale", {...})
    DB->>DB: validasi item & produk milik bisnis, hitung harga server-side
    DB->>DB: cek stok → kurangi stok → insert transactions+items (atomik)
    DB-->>A: {transaction_id,total,...,idempotent_replay}
    A-->>U: sukses → keranjang kosong + request_id baru
```

### 4. OCR Nota

```mermaid
sequenceDiagram
    participant U as User
    participant API as /api/assistant/nota
    participant V as validateImageUpload
    participant P as OcrProvider (mock/google-vision)
    participant ST as structureReceipt
    U->>API: POST FormData(image)
    API->>V: validasi ukuran ≤10MB + MIME + magic bytes
    API->>P: recognize(image)
    P-->>API: OcrProviderResult (rawText, simulation flag)
    API->>ST: structureReceipt(raw)
    ST-->>API: ReceiptOcrResult (draft + warnings)
    API-->>U: draft (TIDAK disimpan — review manual dulu)
```

## Deployment

- **Vercel**: `vercel.json` tidak ada → default Next.js build
  (`next build` → `.next/`). Sudah di-link (`vercel link`), env Supabase
  Production sudah di-set.
- **Region/timezone**: semua agregasi tanggal memakai `Asia/Jakarta`
  via `src/lib/time.ts` (bukan timezone server).
- **Node**: lihat `package.json` engines (tidak dispesifikasi → default
  Vercel Node LTS).

## Batasan Arsitektur yang Disengaja

- Tidak ada background jobs/queue — semua sinkron request-response.
- Tidak ada service role — seluruh akses DB lewat user session + RLS
  (kecuali RPC `create_sale` yang `SECURITY INVOKER`, tetap tunduk RLS).
- AI/OCR opsional: tanpa env key, aplikasi tetap jalan (Mode Simulasi /
  Mock OCR berlabel jujur).
