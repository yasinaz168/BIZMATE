# API_DOCUMENTATION.md — API Routes & Server Actions

Semua endpoint memerlukan session Supabase valid (`auth.getUser()`).
`business_id` selalu dari lookup server — tidak pernah dari request.

## API Routes (`src/app/api/`)

> `POST /api/assistant/process` **dihapus** (audit keamanan 2026-12-04):
> tidak dipakai UI, dan delegasinya mem-`fetch` host dari header
> `Host`/`x-forwarded-proto` sambil meneruskan cookie (risiko SSRF di
> balik proxy). Klien memanggil `/chat`, `/nota`, `/stt`, `/orders` langsung.

### POST `/api/assistant/chat`

Percakapan AI assistant (transaksi).

- **Auth**: wajib login; lookup `businesses` by `owner_id`; tanpa
  business → 409.
- **Rate limit**: scope `chat` — 10/menit + 200/hari per user
  (Upstash; nonaktif bila env Upstash kosong; **fail-closed** bila Redis
  error saat runtime). 429 + `Retry-After` bila terlampaui.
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

### POST `/api/assistant/orders`

AI Order Intelligence — pesan customer → DRAFT order (BELUM transaksi).

- **Auth**: wajib login + lookup `businesses` by `owner_id`; tanpa
  business → 409.
- **Rate limit**: scope `order` — 10/menit + 200/hari per user.
- **Body**: `{ message: string (1–2000), request_id: uuid }` —
  `request_id` UUID wajib dari klien (kunci idempotency pembuatan order).
- **Proses**: `runOrderParser` (LLM atau Mode Simulasi) →
  `validateOrderDraft` (total dihitung ulang server) → INSERT
  `orders` status `pending` dengan `business_id` dari server.
- **Idempotency**: `request_id` sama → unique violation → read-back
  order lama → `{ replay: true }`, tanpa baris baru.
- **Response 200**: `{ ok, order|null, reply, replay?, aiStatus,
  aiStatusReason?, simulationMode }` — `order` null bila pesan bukan
  order / hasil tidak valid (hanya `reply` klarifikasi).
- **PENTING**: route ini TIDAK menulis `transactions` — konversi ke
  transaksi hanya lewat `confirmOrderAction` di `/pesanan`.
- **File**: `src/app/api/assistant/orders/route.ts`.

### POST `/api/assistant/stt`

Speech-to-Text — audio → teks (mengalirkan flow LLM/Order).

- **Auth**: wajib login → 401 (`auth.getUser()` di route; middleware
  tidak menjaga `/api`). Tidak lookup bisnis — STT tidak menyentuh data.
- **Rate limit**: scope `stt` — 10/menit + 100/hari per user; dicek
  SEBELUM body dibaca. 429 + `Retry-After`.
- **Body**: multipart `audio` (file) ≤25MB, MIME MP3/WAV/WebM/OGG.
  Body bukan multipart → 400.
- **Proses**: `registerSttProviders` → Whisper (bila `STT_API_KEY`) atau mock → teks
  Bahasa Indonesia (`language=id`).
- **Response 200**: `{ provider, simulation, text, warnings[] }`.
- **File**: `src/app/api/assistant/stt/route.ts`.

### GET `/api/reports/export`

Export CSV laporan transaksi.

- **Auth**: wajib login + lookup bisnis server-side.
- **Query**: `from` & `to` wajib `YYYY-MM-DD` valid (kalender Jakarta);
  tidak valid → 400.
- **Proses**: fetch transaksi `status='completed'` dalam rentang
  (batas `REPORT_MAX_ROWS`), susun CSV delimiter `;` (ramah Excel
  id-ID) dengan BOM UTF-8.
- **Response 200**: `text/csv` attachment `laporan-YYYY-MM-DD_YYYY-MM-DD.csv`.
- **File**: `src/app/api/reports/export/route.ts` +
  `src/lib/reports/data.ts` (`buildReportCsv`).

### POST `/api/assistant/nota`

OCR foto nota → draft terstruktur (TIDAK menyimpan transaksi).

- **Auth**: wajib login (tidak lookup bisnis — OCR tidak menyentuh data
  bisnis).
- **Body**: `multipart/form-data` field `image` (file).
- **Validasi**: ukuran ≤ 10 MB (`MAX_OCR_IMAGE_BYTES`), MIME
  JPG/PNG/WebP, **magic bytes** otoritatif (jangan percaya
  Content-Type/nama file); declared MIME harus cocok dengan deteksi.
- **Rate limit**: scope `ocr` (10/menit + 100/hari per user), dicek
  sebelum provider dipanggil → 429 + `Retry-After`.
- **Proses**: `registerServerOcrProviders()` → `recognizeReceiptImage`
  → `structureReceipt` (llm-vision: `validateReceiptStructure`) →
  `ReceiptOcrResult`.
- **Response 200**: `{ provider, simulation, rawText, draft, warnings }`
  — `draft` = `ReceiptDraft` (shop_name, transacted_at, items[],
  total; tiap field `OcrField` {value,status}).
- **Error**: 400 input tidak valid (termasuk gambar > 3 MB untuk
  llm-vision), 401 tanpa sesi, 413 > 10 MB, 429 rate limit, 502
  provider OCR gagal (pesan generik), 500 kesalahan lain, 503 Supabase
  belum dikonfigurasi.
- **File**: `src/app/api/assistant/nota/route.ts`.

## Server Actions

### `(auth)/actions.ts`
| Action | Input | Hasil |
|---|---|---|
| `signUpAction` | name,email,password,confirm | signup → `/onboarding` atau pesan cek email |
| `signInAction` | email,password,next? | login → `safeNextPath` (anti open-redirect) |
| `signOutAction` | — | signOut → `/login` (UI selalu lewat dialog konfirmasi) |
| `requestPasswordResetAction` | email | rate limit `password` → `resetPasswordForEmail` (redirect `/auth/callback?next=/atur-ulang-password`); jawaban seragam (anti enumerasi akun) |
| `resetPasswordAction` | password,confirm-password | hanya sesi `amr` "recovery" ≤30 menit (`getClaims`) → `updateUser` → signOut global → `/login?reset=success` |

### `onboarding/actions.ts`
| Action | Input | Hasil |
|---|---|---|
| `saveBusinessAction` | full_name,business_name,category,description?,product_type?,phone? | update profiles + insert businesses → `/dashboard` |

### `(app)/pengaturan/actions.ts`
| Action | Input | Hasil |
|---|---|---|
| `updateBusinessAction` | name,category,description?,product_type?,phone? | update businesses + profiles.phone → revalidate |
| `changePasswordAction` | current-password,new-password,confirm-password | rate limit `password` → verifikasi kata sandi lama (client sementara, `verifyCurrentPassword`) → `updateUser` → signOut `others` |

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

### `(app)/pesanan/actions.ts`
| Action | Input | Hasil |
|---|---|---|
| `confirmOrderAction` | `orderId` (uuid) | order pending milik bisnis → validasi ulang `parsed_items` → klaim status `confirmed` (guard `pending`; kalah race → `already_confirmed`/error "sudah dibatalkan") → insert transaksi income `source='ai_order'` (`request_id=order.id`; gagal → status dikembalikan ke `pending`) → tautkan `transaction_id`; idempotent (sudah confirmed + tertaut → `already_confirmed`; confirmed tanpa `transaction_id` → dilanjutkan/self-heal) |
| `cancelOrderAction` | `orderId` (uuid) | order pending → status `cancelled`; idempotent; order confirmed ditolak |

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
