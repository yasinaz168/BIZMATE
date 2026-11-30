-- =====================================================================
-- BIZMATE — MIGRATION 00008
-- AI Order Intelligence: tabel `orders` + source transaksi 'ai_order'
-- =====================================================================
-- Konteks: pesan customer (mis. WhatsApp) ditempel pengguna → AI
-- menyalin menjadi DRAFT order (parsed_items jsonb) → pengguna
-- KONFIRMASI → order menjadi transaksi income (source='ai_order').
--
-- Prinsip yang dijaga:
--   - orders HANYA menyimpan draft hasil parse; total SELALU dihitung
--     ulang server-side saat insert (kolom `total`) dan saat konfirmasi
--     membuat transaksi (lewat validator aplikasi, bukan mempercayai
--     parsed_items mentah).
--   - status: 'pending' (menunggu konfirmasi) → 'confirmed' (sudah jadi
--     transaksi, transaction_id terisi) / 'cancelled'. Tidak ada DELETE
--     — riwayat order dipertahankan.
--   - request_id: kunci idempotency pembuatan order (UUID dari klien),
--     unique partial index per business — sama seperti transactions.
--   - source 'ai_order': transaksi hasil konfirmasi order — ditambahkan
--     ke CHECK transactions.source (nilai lama tetap diterima).
--   - RLS: seluruh operasi lewat is_business_owner(business_id).
--   - Tanpa service_role & tanpa secret. Idempotent: if not exists /
--     drop … if exists / create or replace.
--
-- Prasyarat fail-fast: businesses, transactions, is_business_owner
-- (00001) wajib sudah ada.
-- Cara menjalankan: Supabase Dashboard → SQL Editor → paste → Run
-- (TIDAK via `supabase db push`), SETELAH 00007.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 0. PRASYARAT (fail-fast)
-- ---------------------------------------------------------------------
do $$
begin
  if to_regclass('public.businesses') is null
     or to_regclass('public.transactions') is null then
    raise exception
      'Prasyarat belum terpenuhi: tabel public.businesses / public.transactions belum ada. Jalankan 00001_core_schema.sql terlebih dahulu.';
  end if;
  if not exists (
    select 1 from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'is_business_owner'
  ) then
    raise exception
      'Prasyarat belum terpenuhi: fungsi public.is_business_owner belum ada. Jalankan 00001_core_schema.sql terlebih dahulu.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 1. TABEL ORDERS — draft pesanan customer hasil AI Order Intelligence
-- ---------------------------------------------------------------------
create table if not exists public.orders (
  id              uuid primary key default gen_random_uuid(),
  business_id     uuid not null references public.businesses (id) on delete cascade,
  -- nama customer bila disebut ("atas nama Budi") — null bila tidak ada
  customer_name   text check (customer_name is null or char_length(btrim(customer_name)) between 1 and 120),
  -- pesan mentah yang ditempel pengguna (audit & re-parse manual)
  raw_message     text not null check (char_length(btrim(raw_message)) between 1 and 2000),
  -- draft item hasil parse AI, divalidasi ulang server sebelum disimpan:
  -- [{title, quantity, unit_price, notes?}] — BUKAN sumber kebenaran harga
  parsed_items    jsonb not null,
  -- total order = SUM(round2(quantity*unit_price)) — dihitung server
  total           numeric(14, 2) not null default 0 check (total >= 0),
  payment_method  text check (payment_method is null or payment_method in ('cash', 'transfer', 'qris', 'ewallet')),
  status          text not null default 'pending' check (status in ('pending', 'confirmed', 'cancelled')),
  -- transaksi yang dihasilkan saat konfirmasi (NULL sampai confirmed)
  transaction_id  uuid references public.transactions (id) on delete set null,
  -- kunci idempotency pembuatan order (UUID dari klien)
  request_id      uuid,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

drop trigger if exists orders_set_updated_at on public.orders;
create trigger orders_set_updated_at
  before update on public.orders
  for each row execute function public.set_updated_at();

create index if not exists orders_business_status_idx
  on public.orders (business_id, status, created_at desc);

-- idempotency: request_id sama per bisnis → unik (parsial, NULL boleh ganda)
create unique index if not exists orders_business_request_uidx
  on public.orders (business_id, request_id)
  where request_id is not null;

-- ---------------------------------------------------------------------
-- 2. SUMBER TRANSAKSI 'ai_order' — perluas CHECK transactions.source
--    (pola sama dengan 00005 §2; nilai lama tetap diterima)
-- ---------------------------------------------------------------------
alter table public.transactions
  drop constraint if exists transactions_source_check;

alter table public.transactions
  add constraint transactions_source_check
  check (source in ('manual', 'ai_chat', 'receipt_scan', 'pos', 'ai_order'));

-- ---------------------------------------------------------------------
-- 3. ROW LEVEL SECURITY — orders
--    SELECT/INSERT/UPDATE untuk pemilik bisnis. DELETE sengaja TIDAK
--    diberikan: pembatalan order lewat status 'cancelled' agar riwayat
--    pesanan customer tetap ada.
-- ---------------------------------------------------------------------
alter table public.orders enable row level security;

drop policy if exists "orders_select_own" on public.orders;
create policy "orders_select_own" on public.orders
  for select using (public.is_business_owner(business_id));

drop policy if exists "orders_insert_own" on public.orders;
create policy "orders_insert_own" on public.orders
  for insert with check (public.is_business_owner(business_id));

drop policy if exists "orders_update_own" on public.orders;
create policy "orders_update_own" on public.orders
  for update using (public.is_business_owner(business_id))
  with check (public.is_business_owner(business_id));

-- ---------------------------------------------------------------------
-- 4. PRIVILEGES — least privilege untuk role authenticated;
--    anon & PUBLIC tidak memiliki apa pun.
-- ---------------------------------------------------------------------
grant select, insert, update
  on table public.orders
  to authenticated;

revoke all on table public.orders from anon;
revoke all on table public.orders from public;

commit;
