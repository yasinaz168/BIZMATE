# DATABASE_SCHEMA.md — Skema Database Bizmate One

Sumber kebenaran: `supabase/migrations/00001`–`00010` (PostgreSQL,
dijalankan manual via Supabase SQL Editor secara berurutan).
Semua migration dibungkus `begin; … commit;`, idempotent, dan
fail-fast pada prasyarat.

## ER Diagram

```mermaid
erDiagram
    profiles ||--o| businesses : "owns (owner_id)"
    businesses ||--o{ products : has
    businesses ||--o{ transactions : has
    businesses ||--o{ ai_conversations : has
    businesses ||--o{ orders : has
    transactions ||--o{ transaction_items : has
    orders }o--o| transactions : "menjadi (transaction_id)"
    ai_conversations ||--o{ ai_messages : has

    profiles {
        uuid id PK "= auth.users.id"
        text full_name
        text phone
        timestamptz created_at
        timestamptz updated_at
    }
    businesses {
        uuid id PK
        uuid owner_id FK "UNIQUE → 1 user = 1 bisnis"
        text name
        text category
        text description
        text product_type
        text phone
        boolean is_active
        timestamptz created_at
        timestamptz updated_at
    }
    products {
        uuid id PK
        uuid business_id FK
        text name "CHECK 1..160"
        text category "≤80"
        numeric selling_price "≥0, (14,2)"
        numeric unit_cost "≥0, nullable"
        numeric stock "≥0, nullable (NULL = tak dilacak)"
        text unit "≤40"
        boolean is_active
        timestamptz created_at
        timestamptz updated_at
    }
    transactions {
        uuid id PK
        uuid business_id FK
        text type "income|expense CHECK"
        text title "1..160"
        numeric quantity "(12,2) default 1, >0"
        numeric unit_price "(14,2) ≥0 default 0"
        numeric total "(14,2) ≥0 default 0"
        timestamptz transacted_at
        text payment_method "cash|transfer|qris|ewallet NULL"
        text notes "≤500"
        text source "manual|ai_chat|ai_order|receipt_scan|pos"
        text status "completed|draft|void"
        numeric discount "(14,2) ≥0 default 0 (00010)"
        timestamptz voided_at "NULL (00010)"
        text void_reason "NULL, ≤300 (00010)"
        uuid request_id "idempotency, unique per business"
        timestamptz created_at
        timestamptz updated_at
    }
    transaction_items {
        uuid id PK
        uuid transaction_id FK
        uuid business_id FK "denormalized"
        uuid product_id FK "ON DELETE SET NULL"
        text product_name "snapshot 1..160"
        numeric quantity "(12,2) >0"
        numeric unit_price "(14,2) ≥0"
        numeric unit_cost "(14,2) ≥0 NULL — snapshot HPP (00010)"
        numeric total "(14,2) ≥0"
        timestamptz created_at
    }
    ai_conversations {
        uuid id PK
        uuid business_id FK
        text title "default 'Percakapan baru'"
        timestamptz last_message_at
        timestamptz archived_at "NULL (00007)"
        timestamptz created_at
        timestamptz updated_at
    }
    ai_messages {
        uuid id PK
        uuid conversation_id FK "CASCADE"
        text role "user|assistant"
        text content
        jsonb structured_data "draft transaksi AI"
        timestamptz created_at
    }
```

## Tabel Detail

### profiles
- Dibuat otomatis oleh trigger `handle_new_user()` pada `auth.users`
  INSERT (full_name dari `raw_user_meta_data`).
- Migration 00003: INSERT policy eksplisit (sebelumnya hanya SELECT/UPDATE
  — potensi bug pembuatan profil).

### businesses
- `owner_id UNIQUE` → 1 user hanya boleh punya 1 bisnis (MVP).
- `updated_at` via trigger `set_updated_at` (kolom di-`alter table … add
  column if not exists` pada 00001, 00003 untuk profiles).

### products
- `stock numeric NULL`: NULL = stok tidak dilacak; CHECK `stock >= 0`
  (migration 00005 — boleh 0, tidak boleh negatif).
- Index: `products_business_idx (business_id)`; ditambah
  `products_business_active_name_idx (business_id, is_active, name)`
  pada 00003.
- `selling_price`/`unit_cost` numeric(14,2) — format rupiah.

### transactions
- `total` DISIMPAN (bukan generated) — dihitung aplikasi/RPC; CHECK `total >= 0`.
- `source`: `manual` (form), `ai_chat` (dari AI assistant), `ai_order`
  (konfirmasi order AI Order Intelligence, migration 00008),
  `receipt_scan` (disiapkan, OCR belum menulis), `pos` (checkout kasir).
- `status`: `completed` (default; SATU-SATUNYA yang masuk ringkasan
  keuangan), `draft`, `void`.
- Migration 00010: `discount` (total = subtotal − diskon pada
  `create_sale` yang dibuat ulang dengan parameter `p_discount`),
  `voided_at`/`void_reason`, dan RPC `void_sale(p_transaction_id,
  p_reason)` — SECURITY DEFINER (policy UPDATE POS ditutup di 00006),
  verifikasi kepemilikan eksplisit via `auth.uid()`, `search_path`
  kosong, EXECUTE hanya untuk `authenticated`; set `status='void'`,
  kembalikan stok item atomik, idempotent.
- `transaction_items.unit_cost` (00010): snapshot modal per unit saat
  terjual (NULL = modal produk belum diisi / data lama).
- `request_id` uuid NULL — idempotency key; **unique partial index**
  `transactions_business_request_uidx ON (business_id, request_id)
  WHERE request_id IS NOT NULL` (migration 00005).
- Migration 00006 menambah GRANT SELECT/INSERT/UPDATE/DELETE + policy
  UPDATE/DELETE yang **menolak source='pos'** (transaksi POS tidak bisa
  diubah/dihapus lewat PostgREST biasa — hanya lewat jalur RPC).
- Index: `transactions_business_date_idx (business_id, transacted_at desc)`
  (00003), `transactions_business_id_idx (business_id, id)` (00001).

### transaction_items
- `business_id` denormalized — diisi dari parent transaction oleh
  `create_sale`; index `transaction_items_business_idx`.
- Composite FK `(transaction_id, business_id)` → menjamin item selalu
  se-bisnis dengan transaksinya (migration 00002).
- Trigger `validate_transaction_item_business` (SECURITY DEFINER,
  search_path='') memverifikasi business_id item = business_id transaksi
  induk sebelum INSERT/UPDATE.
- `product_name` = snapshot nama saat itu — nama produk boleh berubah/
  produk dihapus (`product_id` SET NULL) tanpa merusak histori.
- `total` per item = subtotal baris (dihitung RPC, bukan aplikasi).

### orders (migration 00008 — AI Order Intelligence)

- Draft pesanan customer hasil parse AI (`/api/assistant/orders`);
  status `pending` → `confirmed` (kolom `transaction_id` terisi) /
  `cancelled`. **Tidak ada DELETE** — GRANT hanya SELECT/INSERT/UPDATE;
  pembatalan lewat status agar riwayat pesan customer tetap ada.
- `parsed_items jsonb` = draft item `[{title, quantity, unit_price,
  notes?}]` — **bukan sumber kebenaran**: divalidasi ulang
  (`validateOrderDraft`) saat insert DAN saat konfirmasi.
- `total numeric(14,2)` = dihitung server saat insert; saat konfirmasi
  transaksi dibuat ulang perhitungannya dari `parsed_items`.
- `request_id uuid` — idempotency pembuatan order; unique partial index
  `orders_business_request_uidx ON (business_id, request_id)
  WHERE request_id IS NOT NULL`.
- `transaction_id uuid → transactions(id) ON DELETE SET NULL` — order
  confirmed menunjuk transaksi hasilnya.
- CHECK: `customer_name` ≤120, `raw_message` 1–2000,
  `payment_method in (cash,transfer,qris,ewallet)` atau null,
  `status in (pending,confirmed,cancelled)`.
- Index: `orders_business_status_idx (business_id, status,
  created_at desc)`; trigger `orders_set_updated_at`.
- RLS: SELECT/INSERT/UPDATE `is_business_owner(business_id)`; anon &
  PUBLIC di-revoke.

### ai_conversations / ai_messages
- `ai_messages.conversation_id` FK `ON DELETE CASCADE`.
- `structured_data jsonb` = payload transaksi ternormalisasi dari AI
  (draft yang ditampilkan ke user sebelum simpan).
- `archived_at` (00007) untuk arsip percakapan; index
  `ai_conversations_business_archived_idx`.
- Migrasi 00007: GRANT authenticated (SELECT/INSERT/UPDATE) + **REVOKE
  dari anon & PUBLIC**.
- Migrasi 00009: DELETE `ai_messages` dibuka (dibatasi RLS
  `is_conversation_owner`) untuk fitur edit & kirim ulang — server
  menghapus pesan + balasan setelahnya lalu menyimpan yang baru.
  UPDATE tetap tidak di-grant.

## Functions & Triggers

| Objek | Definisi | Fungsi |
|---|---|---|
| `set_updated_at()` | trigger function | set `updated_at = now()` |
| `is_business_owner(business_uuid)` | `STABLE SECURITY DEFINER` | cek `auth.uid()` = owner bisnis |
| `is_conversation_owner(conversation_uuid)` | `STABLE SECURITY DEFINER` | cek owner lewat conversation→business |
| `handle_new_user()` | trigger pada `auth.users` AFTER INSERT | insert baris `profiles` |
| `validate_transaction_item_business()` | trigger txn_items BEFORE I/U | validasi business_id konsisten |
| `create_sale(business_uuid, method, items jsonb, notes text)` | `SECURITY INVOKER`, `search_path=''` | transaksi POS atomik: validasi produk milik bisnis, hitung total server-side, kurangi stok, insert transaction+items, dukung idempotent replay via `request_id`; dibuat ulang di 00010 dengan `p_discount` + snapshot `unit_cost` |
| `void_sale(p_transaction_id, p_reason)` | `SECURITY DEFINER`, `search_path=''` (00010) | batalkan transaksi milik pemanggil: `status='void'`, `voided_at`, `void_reason`, kembalikan stok atomik, idempotent |

## Row Level Security

Semua tabel RLS-enabled. Pola:

- **profiles**: SELECT/UPDATE hanya `id = auth.uid()` (kebijakan tambahan
  INSERT dari 00003).
- **businesses**: SELECT/INSERT/UPDATE/DELETE `owner_id = auth.uid()`.
- **products / transactions / transaction_items / orders**: semua
  operasi melalui `is_business_owner(business_id)` (orders: tanpa
  DELETE — lihat §orders).
- **ai_conversations**: via `is_business_owner(business_id)` + UPDATE
  policy (00003) agar judul/last_message_at bisa diubah pemilik.
- **ai_messages**: via `is_conversation_owner(conversation_id)`.
- Revoke anon/PUBLIC pada tabel AI (00007).

## Catatan Integritas yang Perlu Diingat

- `transactions.total` dan `transaction_items.total` adalah kolom
  tersimpan — **selalu hitung ulang di server** sebelum insert.
- `transaction_items` hanya boleh ditulis lewat jalur yang mengisi
  `business_id` konsisten (RPC create_sale atau trigger validasi).
- `products.stock` boleh NULL (tak dilacak) atau ≥0; hanya `create_sale`
  yang mengubah stok saat ini — tidak ada penyesuaian stok manual.
- `orders.parsed_items` adalah draft dari AI — selalu validasi ulang
  (`validateOrderDraft`) sebelum dipakai; `orders.total` juga dihitung
  ulang saat konfirmasi transaksi.
- Belum ada tabel `inventory_movements`, `audit_log`.
