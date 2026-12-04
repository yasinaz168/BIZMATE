# AI_INTEGRATION.md — Integrasi AI di Bizmate One

Tiga subsistem AI: **LLM chat** (transaksi via percakapan), **OCR**
(pembacaan nota), dan **Speech-to-Text** (audio → teks). Semua opsional —
tanpa kredensial, aplikasi tetap berjalan dengan mode simulasi yang
berlabel jujur.

## Endpoint AI

Klien memanggil endpoint per jenis input secara langsung:
`/api/assistant/chat` (LLM), `/api/assistant/nota` (OCR),
`/api/assistant/stt` (STT), `/api/assistant/orders` (order). Masing-masing
menegakkan auth + rate limit sendiri.

`POST /api/assistant/process` (lapisan delegasi) dihapus pada audit
keamanan 2026-12-04 — tidak dipakai UI dan delegasi via `fetch` ke host
dari header request berisiko SSRF.

## 1. LLM Chat Assistant

### Konfigurasi (`src/lib/ai/config.ts`)

| Env var | Peran | Default |
|---|---|---|
| `LLM_API_KEY` | API key provider | kosong → Mode Simulasi |
| `LLM_API_BASE_URL` | Base URL kompatibel OpenAI | `https://api.openai.com/v1` |
| `LLM_MODEL` | Model | `gpt-4o-mini` |

`isLLMConfigured()` = `Boolean(LLM_API_KEY)`. Key dibaca server-side
saja — tidak pernah `NEXT_PUBLIC_`.

### Provider (`src/lib/ai/llm.ts`)

- Memanggil `POST {baseUrl}/chat/completions` (format OpenAI-compatible)
  dengan `response_format: {type:"json_object"}` dan system prompt
  `ASSISTANT_SYSTEM_PROMPT`.
- Kompatibel dengan OpenAI, Groq, OpenRouter, dll.
- **Retry**: kegagalan jaringan di-retry terbatas; `logLlmEvent`
  mencatat reason (`timeout|network_error|http_4xx|http_5xx|
  parse_error|no_key`), status code, durasi, model, attempt —
  TIDAK PERNAH api key/prompt/body.
- **Timeout** via AbortController.

### System Prompt (ringkas, dari `llm.ts`)

- Berbahasa Indonesia santai; asisten bisnis bernama Bizmate.
- Tugas: memahami pesan pengguna → keluarkan JSON
  `{reply, action_type, transaction}`.
- `action_type`: `"transaction_ready"` (ada draft transaksi),
  `"none"` (hanya balasan/chat biasa).
- `transaction` field: `type` (income/expense), `title`, `quantity`,
  `unit_price`, `total`, `payment_method` (cash/transfer/qris/ewallet
  atau null), `transacted_at` (YYYY-MM-DD atau null), `notes`.
- Aturan: JANGAN mengarang data; bila info kurang → tanya balik;
  nominal Indonesia ("75rb"=75000, "1,5jt"=1500000); jam/shift
  bukan transaksi.

### Validasi Output (`src/lib/ai/validate.ts`)

- `parseAssistantJson` → parse JSON longgar (toleran fence/kutip).
- `validateTransaction` → normalisasi & validasi ketat:
  - `type` wajib income/expense.
  - `title` 1–160 setelah normalisasi (`normalizeTransactionTitle` —
    pola "[Penjualan|Pembelian|Pembayaran|Pengeluaran] + objek").
  - `quantity` >0 ≤ numeric(12,2); `unit_price` ≥0; `total` dihitung
    ulang `round2(quantity × unit_price)` — TIDAK percaya `total` AI.
  - `payment_method` harus salah satu 4 nilai atau null.
  - `transacted_at` opsional → default hari ini (Jakarta); tidak boleh
    masa depan.
  - `notes` ≤500.
- Hasil = `ValidatedTransaction` + `total` — inilah yang dikirim ke UI
  sebagai preview dan ke `/api/assistant/save`.

### Mode Simulasi (`src/lib/ai/mock-parser.ts`)

- Parser rule-based deterministik (regex kata kunci income/expense,
  nominal "Rp75.000"/"30rb"/"2juta", tanggal relatif "kemarin/hari ini",
  quantity kata bilangan).
- Konteks klarifikasi: `parseSimulationWithHistory` memakai maks 2
  giliran user relevan; `isClarificationReply` mendeteksi jawaban
  pendek; pertanyaan satuan-vs-total tidak dilewati dengan tebakan.
- Output melewati validator & konfirmasi yang sama dengan LLM —
  simulasi tidak pernah menulis DB langsung.
- UI menampilkan badge/label mode simulasi (`simulationMode` di
  response chat).

### Alur Data

```mermaid
flowchart LR
    U["User message"] --> API["/api/assistant/chat"]
    API -->|history 14 msgs| R["runAssistant()"]
    R -->|LLM_API_KEY ada| L["LLM chat/completions"]
    R -->|tidak ada / gagal| M["parseSimulationWithHistory"]
    L --> V["validateTransaction"]
    M --> V
    V -->|draft valid| API
    API --> DB[("ai_messages + structured_data")]
    API --> UI["Preview → user konfirmasi"]
    UI --> SAVE["/api/assistant/save"]
    SAVE --> T[("transactions source='ai_chat'")]
```

## 2. AI Order Intelligence

Pesan customer (mis. dari WhatsApp, ditempel manual) → draft order →
konfirmasi user → transaksi `source='ai_order'`.

### Parser (`src/lib/ai/order-llm.ts` + `order-mock.ts`)

- `runOrderParser(message, businessName)` → `OrderLlmResult`
  `{parsed, simulationMode, status, reason?}` — paralel dengan
  `runAssistant`.
- Kontrak output: `OrderParseResponse` `{reply, customer_name,
  payment_method, items[]}` — items berisi intent saja; harga yang
  tidak disebut TIDAK boleh dikarang (system prompt eksplisit).
- Retry/timeout identik `llm.ts` (maks 2 percobaan, deadline 23 dtk,
  retry hanya error transient); provider gagal → fallback simulasi
  berlabel `provider_error`.
- **Mode Simulasi** `parseOrderSimulation`: rule-based — pesan dipecah
  per baris/koma/`;`/"dan <angka>"; tiap segmen butuh nominal yang bisa
  ditafsirkan (`@`/`per`/`seharga` = harga satuan, `total` = total
  segmen); segmen ambigu (jumlah + nominal tanpa penanda, multi nominal)
  DILEWATI dan dilaporkan di `reply` — tidak ditebak.

### Validasi & Penyimpanan

- `validateOrderDraft` (`src/lib/orders/validate.ts`) dipakai dua kali:
  setelah parse (sebelum INSERT `orders`) dan saat konfirmasi (bacaan
  ulang `parsed_items` dari DB). `total = Σ round2(qty × harga)`
  selalu dihitung di validator — kolom `total` di `orders` dan
  `transactions` bukan input tepercaya.
- `POST /api/assistant/orders`: rate limit scope `order`, `request_id`
  UUID idempotency (`orders_business_request_uidx`), status selalu
  `pending` — TIDAK menulis transactions.
- Konversi → transaksi: `buildOrderTransactionPayload`
  (`src/lib/orders/confirm.ts`) + `confirmOrderAction` — klaim status
  pending → confirmed DULU (guard `.eq("status","pending")`, anti race
  dengan pembatalan), lalu insert `transactions` dengan
  `request_id = order.id` (idempotency kedua) dan tautkan
  `transaction_id`. Insert gagal → klaim dikembalikan ke pending.

```mermaid
flowchart LR
    MSG["Pesan customer (paste)"] --> API["/api/assistant/orders"]
    API --> P["runOrderParser (LLM / simulasi)"]
    P --> V["validateOrderDraft"]
    V -->|valid| O[("orders status='pending'")]
    V -->|bukan order| R["reply klarifikasi"]
    O --> UI["/pesanan — review draf"]
    UI -->|Konfirmasi| ACT["confirmOrderAction"]
    ACT --> T[("transactions source='ai_order'")]
    ACT --> O2[("orders status='confirmed'")]
```

## 3. Speech-to-Text (STT)

### Konfigurasi (`src/lib/stt/config.ts`)

| Env var | Peran |
|---|---|
| `STT_PROVIDER` | `"mock"` (default) atau `"whisper"` |
| `STT_API_KEY` | API key LLM (sama dengan LLM chat — hemat biaya) |
| `STT_API_BASE_URL` | endpoint opsional (default OpenAI) |
| `STT_MODEL` | model Whisper (default `whisper-1`) |

`isSttConfigured()` = `Boolean(STT_API_KEY)`. Key dibaca server-side
saja — tidak pernah `NEXT_PUBLIC_`.

### Provider (`src/lib/stt/`)

- `types.ts`: kontrak `SttProvider`, `SttProviderResult`, `SttResult`,
  `SttField` (status read/needs_review/unread).
- `registry.ts`: `registerSttProviders()` → Whisper bila `STT_API_KEY`
  ada, else mock. Konstanta `MAX_STT_AUDIO_BYTES` (25MB),
  `ALLOWED_STT_MIME_TYPES` (MP3/WAV/WebM).
- `mock.ts`: provider simulasi deterministik — teks contoh Bahasa
  Indonesia berlabel `[SIMULASI]` + `simulation:true`.
- `whisper.ts`: provider nyata — OpenAI Whisper v2 (POST
  `/audio/transcriptions`, multipart `file`, model `whisper-1`,
  language `id`). Timeout 60 detik via AbortController.

### API

- `POST /api/assistant/stt`: auth (401) → rate limit scope `stt`
  (10/menit + 100/hari, 429) → multipart `audio` → validasi ukuran
  ≤25MB, MIME → provider → `{provider, simulation, text, warnings[]}`.

### UI

- `AudioRecorder` (`src/components/audio-recorder.tsx`): tombol mic →
  MediaRecorder browser → record WebM → POST ke `/api/assistant/stt`
  → teks masuk ke chat/notes. Dipasang di `/assistant` (sebelah tombol
  kirim) dan `/transaksi/baru` (sebelah textarea catatan).

## 4. OCR Receipt Scanner

### Konfigurasi (`src/lib/ocr/config.ts`)

| Env var | Peran |
|---|---|
| `OCR_PROVIDER` | `"mock"` (default), `"llm-vision"` (rekomendasi), atau `"google-vision"` |
| `OCR_VISION_MODEL` | model vision untuk `llm-vision` (default `qwen/qwen3.8-27b`); memakai `LLM_API_KEY`/`LLM_API_BASE_URL` yang sama dengan chat |
| `OCR_API_KEY` / `OCR_API_BASE_URL` | provider generik (opsional) |
| `GOOGLE_APPLICATION_CREDENTIALS_JSON` | isi JSON service account (server-only) |
| `GOOGLE_APPLICATION_CREDENTIALS` | path file key JSON |
| `GOOGLE_CLOUD_PROJECT` / `GOOGLE_VISION_LOCATION` | project/lokasi Google |

Semua variabel Google TANPA `NEXT_PUBLIC_` — mustahil masuk bundle
browser. Kredensial divalidasi ketat (`type==="service_account"`,
`client_email` email, `private_key` PEM, normalisasi `\n`) — error
`OcrConfigError` TIDAK memuat isi kredensial.

### Provider (`src/lib/ocr/`)

- `types.ts`: kontrak `OcrProvider`, `OcrProviderResult`,
  `ReceiptOcrResult`, `ReceiptDraft`, `OcrField` (status
  read/needs_review/unread).
- `provider.ts` + `registry.ts`: registry provider + konstanta
  `MAX_OCR_IMAGE_BYTES` (10MB), `ALLOWED_OCR_MIME_TYPES`.
- `mock.ts`: provider simulasi — output deterministik berlabel
  `[SIMULASI]` + `simulation:true`.
- `google-vision.ts`: provider nyata — `google-auth-library` untuk
  access token (scope `cloud-vision`), POST Vision REST
  `/v1/images:annotate` `DOCUMENT_TEXT_DETECTION`, `languageHints:
  ["id","en"]`. Error disaring (`status`+`code` saja — tidak pernah
  `message`/`details` mentah). Return `rawText` + confidence rata-rata
  halaman (null bila tidak ada — tidak dikarang).
- `llm-vision.ts`: provider nyata via model vision kompatibel OpenAI
  (Groq). Satu panggilan `/chat/completions` dengan gambar (data URL
  base64, JSON mode, `temperature: 0`) → `{ is_receipt, raw_text,
  shop_name, date, items[], total }`. `rawText` = transkripsi model;
  `structured` diteruskan MENTAH (tak terpercaya). Batas gambar 3 MB
  (batas request base64 Groq ±4 MB); retry sekali untuk 429/5xx/jaringan;
  gagal → `OcrProviderError` eksplisit (bukan data contoh).
- `validate-structure.ts`: `validateReceiptStructure` — anti angka
  karangan. Status `read` HANYA bila nilai ditemukan di transkripsi
  (`amountsInText` mengenali format "25.000"/"1.250.000,00"); nilai yang
  tidak ditemukan, qty×harga≠subtotal, jumlah item≠total, atau tanggal
  masa depan → `needs_review`; kosong/tidak valid → `unread`. Maks 50 item.
- `draft-view.ts`: helper UI — ringkasan item ke kolom catatan (≤500).
- `register.ts`: `registerServerOcrProviders()` — google-vision tanpa
  kredensial → fallback mock (jujur); kredensial invalid → error
  eksplisit (bukan fallback diam-diam); `llm-vision` tanpa `LLM_API_KEY`
  → mock berlabel.
- `image-validate.ts`: validasi upload — ukuran, MIME, **magic bytes**
  (JPEG `FF D8 FF`, PNG `89 50…`, WebP `RIFF…WEBP`); declared MIME harus
  cocok deteksi.
- `structure.ts`: `structureReceipt` — teks kosong → semua unread +
  warning; mock → draft contoh berlabel SIMULASI; provider dengan
  `structured` (llm-vision) → `validateReceiptStructure`; model bilang
  bukan nota → semua unread + pesan spesifik; provider teks saja
  (google-vision) → unread + warning "struktur otomatis belum aktif".
  **Tidak pernah menulis DB.**

### Status Implementasi Nyata

- API `/api/assistant/nota` ✅ (mock, llm-vision, google-vision) +
  rate limit scope `ocr` (10/menit + 100/hari).
- **llm-vision** ✅ menghasilkan draft terstruktur (toko, tanggal, item,
  total) dengan status per field. Belum diuji dengan foto nota nyata di
  produksi — butuh `OCR_PROVIDER=llm-vision` + model vision tersedia
  pada key.
- Google Vision: rawText nyata, draft masih unread (tidak dipakai lagi
  sebagai rekomendasi).
- UI `/assistant/nota`: foto dikecilkan di browser (sisi terpanjang
  1600px, JPEG 85%) sebelum upload; tabel item + tanda kuning
  "perlu dicek"; disimpan sebagai SATU transaksi (default pengeluaran)
  sebesar total, rincian item di catatan, lewat `/api/assistant/nota-save`.

## 4. Prinsip AI yang Dijaga di Seluruh Aplikasi

1. **Tidak menebak** — field tak terbaca = null/unread; AI menanyakan
   balik daripada mengarang.
2. **Keluaran AI = intent** — wajib preview + konfirmasi user sebelum
   menyentuh `transactions`.
3. **Total selalu dihitung ulang server-side** — `total` dari AI
   diabaikan, dihitung `quantity × unit_price` ternormalisasi.
4. **Simulasi berlabel jujur** — `simulation:true` + `[SIMULASI]` +
   warning; tidak pernah diklaim sebagai hasil nyata.
5. **Tidak ada secret di log** — `logLlmEvent`/`logDbError` tersanitasi.
6. **Rate limit & idempotency** pada semua jalur tulis AI.
7. **Konteks terbatas** — hanya 14 pesan terakhir; percakapan lain
  tidak bocor (dicek `business_id` di server).
