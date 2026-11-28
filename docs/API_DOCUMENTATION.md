# API_DOCUMENTATION.md — API Routes & Server Actions

Semua endpoint memerlukan session Supabase valid (`auth.getUser()`).
`business_id` selalu dari lookup server — tidak pernah dari request.

## API Routes (`src/app/api/`)

### POST `/api/assistant/chat`

Percakapan AI assistant (transaksi).

- **Auth**: wajib login; lookup `businesses` by `owner_id`; tanpa
  business → 409.
- **Rate limit**: scope `chat` — 10/menit + 200/hari per user
  (Upstash; fail-open tanpa Redis). 429 + `Retry-After` bila terlampaui.
- **Body**: `{ message: string (1–4000), conversationId?: uuid }`.
  `conversationId` harus UUID valid dan milik bisnis user — selain itu
  percakapan baru dibuat.
- **Proses**: insert pesan user → ambil 14 pesan terakhir (DESC →
  reverse kronologis) → `runAssistant(history, businessName)` →
  insert pesan assistant (`structured_data` = payload transaksi
  ternormalisasi atau null) → update `last_message_at`.
- **Response 200**: `{ reply, conversationId, transaction?, simulationMode }`
  - `transaction` = intent AI (belum disimpan).
- **Error**: 400 validasi, 401 tanpa sesi, 409 tanpa bisnis,
  429 rate limit, 500 kegagalan server (pesan generik).
- **File**: `src/app/api/assistant/chat/route.ts`.

### POST `/api/assistant/save`

Simpan transaksi hasil konfirmasi user dari AI chat.

- **Auth**: sama dengan chat.
- **Rate limit**: scope `save` — 10/menit + 200/hari.
- **Body**: `{ conversationId: uuid, transaction: {...}, request_id: uuid }`.
  `transaction` = hasil `validateTransaction` (type,title,quantity,
  unit_price,total,transacted_at/payment_method/transacted_at_iso,
  notes). `request_id` UUID wajib.
- **Idempotency**: `request_id` dicek terhadap `transactions` bisnis
  ini — payload sama → `{saved:true, transaction_id, replayed:true}`;
  payload beda → 409 `PAYLOAD_MISMATCH`; baru → insert
  `source='ai_chat'`, `status='completed'` → update
  `last_message_at` percakapan.
- **Response**: `{ saved: true, transaction_id, replayed? }`.
- **File**: `src/app/api/assistant/save/route.ts`.

### POST `/api/assistant/nota`

OCR foto nota → draft terstruktur (TIDAK menyimpan transaksi).

- **Auth**: wajib login (tidak lookup bisnis — OCR tidak menyentuh data
  bisnis).
- **Body**: `multipart/form-data` field `image` (file).
- **Validasi**: ukuran ≤ 10 MB (`MAX_OCR_IMAGE_BYTES`), MIME
  JPG/PNG/WebP, **magic bytes** otoritatif (jangan percaya
  Content-Type/nama file); declared MIME harus cocok dengan deteksi.
- **Proses**: `registerServerOcrProviders()` → `recognizeReceiptImage`
  → `structureReceipt` → `ReceiptOcrResult`.
- **Response 200**: `{ provider, simulation, rawText, draft, warnings }`
  — `draft` = `ReceiptDraft` (shop_name, transacted_at, items[],
  total; tiap field `OcrField` {value,status}).
- **Error**: 400 input tidak valid, 401 tanpa sesi, 503 provider tidak
  tersedia, 500 kegagalan OCR (pesan dari `OcrProviderError`, aman).
- **File**: `src/app/api/assistant/nota/route.ts`.

## Server Actions

### `(auth)/actions.ts`
| Action | Input | Hasil |
|---|---|---|
| `signUpAction` | name,email,password,confirm | signup → `/onboarding` atau pesan cek email |
| `signInAction` | email,password,next? | login → `safeNextPath` (anti open-redirect) |
| `signOutAction` | — | signOut → `/login` |

### `onboarding/actions.ts`
| Action | Input | Hasil |
|---|---|---|
| `saveBusinessAction` | full_name,business_name,category,description?,product_type?,phone? | update profiles + insert businesses → `/dashboard` |

### `(app)/pengaturan/actions.ts`
| Action | Input | Hasil |
|---|---|---|
| `updateBusinessAction` | name,category,description?,product_type?,phone? | update businesses + profiles.phone → revalidate |

### `(app)/produk/actions.ts`
| Action | Input | Hasil |
|---|---|---|
| `createProductAction` | ProductInput fields | insert products (business_id server) |
| `updateProductAction` | id + ProductInput | update products |
| `setProductActiveAction` | id, is_active | toggle aktif/nonaktif |

### `(app)/kasir/actions.ts`
| Action | Input | Hasil |
|---|---|---|
| `createSaleAction` | `{request_id, payment_method, items[], notes}` | validasi → RPC `create_sale` → `CreateSaleResult` |

### `(app)/transaksi/baru/actions.ts`
| Action | Input | Hasil |
|---|---|---|
| `createManualTransactionAction` | `{type,title,quantity,unitPrice,transactedAt,paymentMethod,notes,requestId}` | validasi → hitung total server → idempotency → insert `source='manual'` |

## Pola Umum Server Action

- Signature `async (prevState, formData)` untuk `useActionState`, atau
  argumen objek untuk client components.
- `auth.getUser()` di awal; tanpa user → error/redirect.
- `business_id` dari `.from("businesses").select("id").eq("owner_id", user.id)`.
- Error DB → `logDbError`/`logAppError` (server log aman), user hanya
  menerima pesan generik Bahasa Indonesia.
- Sukses → `revalidatePath`/`redirect` seperlunya.

## Endpoint yang TIDAK Ada

- Tidak ada REST API publik untuk transaksi/produk (semua lewat
  Server Actions / RSC).
- Tidak ada webhook (WhatsApp, payment gateway, dll).
