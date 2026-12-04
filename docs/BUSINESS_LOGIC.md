# BUSINESS_LOGIC.md — Aturan Bisnis Bizmate One

Semua aturan di bawah diverifikasi dari kode aktual. Yang tidak dapat
dibuktikan dari kode ditandai **UNKNOWN**.

## 1. Model Bisnis

- **1 pengguna = 1 bisnis** (`businesses.owner_id UNIQUE`). Tidak ada
  konsep multi-bisnis per user, tidak ada tim/role — semua data adalah
  milik owner tunggal.
- **Sumber kebenaran harga**: tabel `products` di database. Klien tidak
  pernah dipercaya untuk harga/nama/total (POS, transaksi manual
  menghitung ulang di server/RPC).
- **Bisnis nonaktif**: kolom `is_active` ada di `businesses` tetapi
  TIDAK ada alur yang mengubahnya — saat ini hanya `true`. UNKNOWN
  apakah ada rencana deaktivasi bisnis.

## 2. Transaksi

### Jenis & status
- `type`: `income` (Pemasukan) | `expense` (Pengeluaran) — CHECK di DB.
- `status`: `completed` (default) | `draft` | `void`.
- **Hanya `completed` yang masuk ringkasan keuangan** — dashboard,
  summary daftar transaksi, dan query totals memfilter
  `status='completed'` (lihat `openTransactionTotals` di
  `src/lib/transactions/filters.ts` dan guard di `summarizeTransactionTotals`).
  Draft/void tidak dihitung di mana pun.
- **Tidak ada alur void/refund di UI** — status `void` tersedia di skema
  tetapi belum ada fitur yang mengubahnya.

### Perhitungan
- `total` disimpan di DB (bukan generated column):
  - Manual/AI: `total = round2(quantity × unit_price)` di validator
    server.
  - POS: dihitung di RPC `create_sale` — `round2(quantity ×
    products.selling_price)` per item, dijumlah.
- **Timezone bisnis**: semua tanggal "hari ini/bulan ini" dan filter
  tanggal memakai **Asia/Jakarta** (`src/lib/time.ts`) — tidak
  bergantung timezone server hosting.
- Tanggal transaksi manual tidak boleh di masa depan (validator
  `manual-validate.ts`); input disimpan sebagai `12:00 WIB` hari
  tersebut agar aman dari pergeseran hari.

### Sumber (`source`)
`manual` | `ai_chat` | `ai_order` | `receipt_scan` | `pos`.
`ai_order` = transaksi hasil konfirmasi order AI Order Intelligence
(migration 00008); `receipt_scan` belum dipakai penulisan
(transaksi dari OCR belum ada — OCR hanya menghasilkan draft).

### Idempotency
- `request_id` UUID dibuat oleh **klien** (server tidak membuat).
- Unique partial index `(business_id, request_id) WHERE request_id IS
  NOT NULL` — satu request_id hanya boleh menghasilkan satu transaksi
  per bisnis.
- Bila request_id sama:
  - Payload identik → kembalikan transaksi lama (replay),
    `idempotent_replay`/`replayed: true`.
  - Payload beda → error konflik (HTTP 409 di `/api/assistant/save`,
    `PAYLOAD_MISMATCH` di manual).
- Berlaku untuk: input manual, simpan AI chat, POS (`create_sale`).

### Pembatasan mutasi
- Transaksi `source='pos'` **tidak bisa di-UPDATE/DELETE** lewat
  PostgREST (policy 00006) — hanya lewat jalur RPC. Transaksi lain bisa
  di-update/delete pemilik bisnis lewat API (belum ada UI edit/hapus
  transaksi — UNKNOWN apakah disengaja untuk MVP).
- `transaction_items` hanya ditulis oleh `create_sale` saat ini.

## 3. Produk & Stok

- `stock` NULL = stok **tidak dilacak** (selalu boleh dijual di POS).
  `stock >= 0` = dilacak; POS menolak bila stok kurang.
- Stok **hanya berkurang** via `create_sale` (penjualan POS). Tidak ada:
  - penambahan stok manual, penyesuaian stok, stok masuk/keluar,
  - notifikasi stok menipis,
  - histori pergerakan stok (kartu stok),
  - pemotongan stok dari transaksi non-POS (manual/AI) — UNKNOWN apakah
    disengaja (transaksi non-POS tidak terhubung ke produk).
- Produk nonaktif (`is_active=false`) tidak muncul di kasir tetapi tetap
  di katalog & histori.

## 4. Kasir (POS)

- Checkout minimal 1 item, maks 100 item per transaksi.
- Keranjang mengizinkan quantity desimal (numeric(12,2)); duplikat
  `product_id` diagregasi deterministik oleh RPC.
- Metode bayar: `cash` | `transfer` | `qris` | `ewallet` — **wajib**
  dipilih saat checkout (beda dengan transaksi manual/AI yang nullable).
- Total & item_count dikembalikan RPC; UI menampilkan estimasi dari
  `sumSale()` yang identik perhitungannya dengan RPC.

## 5. AI Chat → Transaksi

- AI menghasilkan **intent** (`action_type: "transaction_ready"` +
  objek transaksi ternormalisasi), BUKAN tulisan langsung ke DB.
- Wajib ada **preview + konfirmasi pengguna** sebelum
  `/api/assistant/save` menulis `transactions` (`source='ai_chat'`,
  `status='completed'`).
- Field opsional yang tidak terbaca (payment_method, transacted_at)
  boleh null → default hari ini / tanpa metode.
- Mode Simulasi (tanpa `LLM_API_KEY`): parser rule-based yang
  deterministik, tetap melewati validator & konfirmasi yang sama;
  hasil diberi label simulasi di UI.
- Konteks: maksimal **14 pesan terakhir** (user+assistant) per
  percakapan; percakapan baru dibuat otomatis per bisnis.
- Rate limit: 10 chat/menit + 200/hari per user (Upstash; nonaktif
  bila Redis tidak dikonfigurasi; **fail-closed** bila Redis error).

## 5b. AI Order Intelligence (Pesanan)

- Pesan customer → parser AI/simulasi → **draft order** di tabel
  `orders` (status `pending`). Order BUKAN transaksi — ia hanya intent
  terstruktur + audit (`raw_message`).
- **Konfirmasi vs batal**: status order diklaim `pending → confirmed`
  SEBELUM transaksi dibuat; pembatalan memakai guard `pending` yang
  sama, sehingga order `cancelled` tidak pernah punya transaksi
  tercatat. Order `confirmed` tanpa `transaction_id` (proses terputus)
  ditampilkan tombol "Selesaikan Konfirmasi" yang melanjutkan secara
  idempotent.
- **Konfirmasi wajib**: `confirmOrderAction` memvalidasi ulang
  `parsed_items` dari DB (`validateOrderDraft`), menghitung ulang
  total, lalu insert SATU transaksi income `source='ai_order'`,
  `status='completed'`, `payment_method` default `cash` bila null.
- Order `confirmed` tidak bisa dibatalkan (sudah menjadi transaksi —
  void transaksi adalah alur terpisah yang belum ada). Order
  `pending` bisa `cancelled`; tidak ada DELETE orders.
- Idempotency ganda: `orders.request_id` (pembuatan draft) dan
  `transactions.request_id = order.id` (konversi) — keduanya unique
  partial index per bisnis.
- Parser simulasi order konservatif: segmen ambigu (jumlah + nominal
  tanpa `@`/`per`/`total`) dilewati & dilaporkan, tidak ditebak.

## 6. OCR Nota

- OCR menghasilkan **draft** (`ReceiptDraft`) untuk review manual —
  tidak ada penyimpanan otomatis ke `transactions`.
- Field status `read | needs_review | unread`; unread = null,
  tidak pernah ditebak.
- Mode Simulasi (mock) selalu berlabel `[SIMULASI]` + warning di hasil.
- Provider Google Vision nyata saat ini hanya mengembalikan `rawText`
  + confidence — struktur otomatis belum aktif (unread + warning jujur).

## 7. Dashboard & Insight

- Dashboard menampilkan data `transactions` `status='completed'`:
  penjualan hari ini/bulan ini, jumlah transaksi bulan ini, pengeluaran,
  tren 14 hari, top produk (dari `transaction_items.product_name`?),
  transaksi terbaru, dan insight rule-based.
- Insight (`src/lib/insight.ts`) adalah **rule-based deterministik** —
  bukan LLM; setiap insight berbasis data yang benar-benar ada
  (tidak ada statistik karangan).
- Perhitungan detail agregasi: lihat `src/lib/dashboard-data.ts`.

## 8. Yang Belum Ada (aturan bisnis yang belum didefinisikan)

- Order sudah menjadi "transaksi pending konfirmasi"; yang belum ada
  adalah order yang terhubung ke katalog produk / stok.
- Tidak ada kategori pengeluaran baku, tidak ada anggaran.
- Tidak ada P&L formal (labarugi) — laporan `/laporan` merangkum
  pemasukan/pengeluaran/laba periode berjalan, bukan pembukuan resmi.
- Tidak ada multi-mata-uang (selalu IDR).
- Tidak ada pajak/NPWP.
- **UNKNOWN**: apakah transaksi manual/AI ke produk katalog akan
  memotong stok di masa depan.
