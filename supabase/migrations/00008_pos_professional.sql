-- =====================================================================
-- BIZMATE — MIGRATION 00008
-- POS Profesional: diskon, HPP (modal) snapshot, pembatalan (void) atomik
-- =====================================================================
--
-- Latar belakang (riset keluhan UMKM terhadap aplikasi kasir):
--   - Tidak bisa membatalkan/menggagalkan transaksi salah ketik → stok &
--     laporan jadi tidak akurat.
--   - Tidak ada diskon/potongan harga saat checkout.
--   - Laporan hanya omzet; laba sebenarnya tidak diketahui karena modal
--     (HPP) tidak ikut tercatat saat barang terjual.
--
-- Isi migration (idempotent, satu transaksi):
--   1. transaction_items.unit_cost  — snapshot modal per unit saat terjual
--      (NULL = modal produk belum diisi / data lama).
--   2. transactions.discount        — potongan harga (>= 0, default 0).
--      transactions.voided_at / void_reason — jejak pembatalan.
--   3. create_sale (dibuat ulang)   — parameter baru p_discount, snapshot
--      unit_cost, total = subtotal − diskon. Kontrak lama tetap berlaku
--      (idempotency, stok atomik, harga dari DB).
--   4. void_sale                    — membatalkan transaksi: status 'void',
--      stok dikembalikan ATOMIK, idempotent (void dua kali = aman).
--
-- Keamanan:
--   - create_sale tetap SECURITY INVOKER (RLS berlaku penuh).
--   - void_sale = SECURITY DEFINER karena policy UPDATE transaksi POS
--     sengaja ditutup (00006). Fungsi ini memverifikasi KEPEMILIKAN
--     secara eksplisit lewat auth.uid() → bisnis milik pemanggil, memakai
--     search_path kosong, dan hanya EXECUTE untuk authenticated.
--   - Tidak ada data yang dihapus. Transaksi void tetap tersimpan
--     (jejak audit) dan dikecualikan dari semua laporan (status <> completed).
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 0. Prasyarat (fail-fast)
-- ---------------------------------------------------------------------
do $$
begin
  if to_regprocedure('public.create_sale(uuid, text, jsonb, text)') is null
     and to_regprocedure('public.create_sale(uuid, text, jsonb, text, numeric)') is null then
    raise exception
      'Prasyarat belum terpenuhi: fungsi create_sale belum ada. Jalankan 00005_pos_setup.sql terlebih dahulu.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 1. Kolom baru
-- ---------------------------------------------------------------------
alter table public.transaction_items
  add column if not exists unit_cost numeric(14, 2)
  check (unit_cost is null or unit_cost >= 0);

alter table public.transactions
  add column if not exists discount numeric(14, 2) not null default 0
  check (discount >= 0);

alter table public.transactions
  add column if not exists voided_at timestamptz;

alter table public.transactions
  add column if not exists void_reason text
  check (void_reason is null or char_length(void_reason) <= 300);

-- ---------------------------------------------------------------------
-- 2. create_sale v2 (dibuat ulang — signature berubah: + p_discount)
-- ---------------------------------------------------------------------
drop function if exists public.create_sale(uuid, text, jsonb, text);
drop function if exists public.create_sale(uuid, text, jsonb, text, numeric);

create or replace function public.create_sale(
  p_request_id uuid,
  p_payment_method text,
  p_items jsonb,
  p_notes text default null,
  p_discount numeric default 0
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_owner_id       uuid := auth.uid();
  v_business_id    uuid;
  v_payload_count  integer;
  v_agg_count      integer := 0;
  v_agg            jsonb := '{}'::jsonb;
  v_agg_qty        numeric := 0;
  v_raw            jsonb;
  v_pid_text       text;
  v_pid            uuid;
  v_qty            numeric;
  v_key            text;
  v_i              integer;
  v_name           text;
  v_price          numeric(14, 2);
  v_cost           numeric(14, 2);
  v_stock          numeric(14, 2);
  v_names          text[] := '{}';
  v_active         boolean;
  v_subtotal       numeric;
  v_gross          numeric(14, 2) := 0;
  v_discount       numeric(14, 2) := 0;
  v_net            numeric(14, 2) := 0;
  v_total_quantity numeric(12, 2) := 0;
  v_summary_price  numeric(14, 2) := 0;
  v_title          text;
  v_transaction_id uuid;
  v_prev_total     numeric(14, 2);
  v_prev_discount  numeric(14, 2);
  v_prev_count     integer;
  v_prev_qty       numeric;
  v_prev_payment   text;
  v_prev_notes     text;
begin
  -- ===================== VALIDASI PARAMETER =====================
  if p_request_id is null then
    raise exception 'request_id wajib diisi.';
  end if;

  if p_payment_method is null
     or p_payment_method not in ('cash', 'transfer', 'qris', 'ewallet') then
    raise exception 'Metode pembayaran tidak valid.';
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'Daftar item harus berupa array.';
  end if;

  v_payload_count := jsonb_array_length(p_items);
  if v_payload_count < 1 then
    raise exception 'Keranjang belanja kosong.';
  end if;
  if v_payload_count > 100 then
    raise exception 'Maksimal 100 item dalam satu transaksi.';
  end if;

  if p_notes is not null and char_length(p_notes) > 500 then
    raise exception 'Catatan maksimal 500 karakter.';
  end if;

  if p_discount is null or p_discount = 'NaN'::numeric or p_discount < 0 then
    raise exception 'Diskon tidak valid.';
  end if;
  if p_discount > 999999999999.99 then
    raise exception 'Diskon melebihi batas.';
  end if;
  v_discount := round(p_discount, 2);

  if v_owner_id is null then
    raise exception 'Sesi tidak valid. Silakan login ulang.';
  end if;

  -- ============ BISNIS PEMANGGIL — dari auth, BUKAN dari klien ============
  select b.id into v_business_id
  from public.businesses b
  where b.owner_id = v_owner_id;

  if v_business_id is null then
    raise exception 'Profil bisnis belum ada.';
  end if;

  if not public.is_business_owner(v_business_id) then
    raise exception 'Anda tidak memiliki akses ke bisnis ini.';
  end if;

  -- ======= AGREGASI ITEM (deterministik) + VALIDASI RINGAN =======
  for v_i in 0 .. v_payload_count - 1 loop
    v_raw := p_items -> v_i;
    if jsonb_typeof(v_raw) <> 'object' then
      raise exception 'Format item tidak valid.';
    end if;

    v_pid_text := v_raw ->> 'product_id';
    if v_pid_text is null or v_pid_text = '' then
      raise exception 'product_id wajib diisi pada setiap item.';
    end if;
    begin
      v_pid := v_pid_text::uuid;
    exception
      when invalid_text_representation then
        raise exception 'product_id tidak valid.';
    end;

    if v_raw ->> 'quantity' is null or v_raw ->> 'quantity' = '' then
      raise exception 'quantity wajib diisi pada setiap item.';
    end if;
    begin
      v_qty := (v_raw ->> 'quantity')::numeric;
    exception
      when invalid_text_representation or numeric_value_out_of_range then
        raise exception 'quantity harus berupa angka.';
    end;

    if v_qty = 'NaN'::numeric then
      raise exception 'quantity tidak valid.';
    end if;
    if v_qty > 9999999999.99 then
      raise exception 'quantity melebihi batas.';
    end if;
    v_qty := round(v_qty, 2);
    if not (v_qty > 0) then
      raise exception 'quantity harus lebih besar dari 0.';
    end if;

    v_agg := v_agg || jsonb_build_object(
      v_pid::text,
      coalesce((v_agg ->> v_pid::text)::numeric, 0) + v_qty
    );
    v_agg_qty := v_agg_qty + v_qty;
  end loop;

  select count(*) into v_agg_count
  from jsonb_object_keys(v_agg) as t (k);

  -- ================== FAST-PATH IDEMPOTENCY ==================
  select t.id, t.total, t.discount, t.payment_method, t.notes
    into v_transaction_id, v_prev_total, v_prev_discount, v_prev_payment, v_prev_notes
  from public.transactions t
  where t.business_id = v_business_id
    and t.request_id = p_request_id;

  if v_transaction_id is not null then
    select count(*), coalesce(sum(i.quantity), 0)
      into v_prev_count, v_prev_qty
    from public.transaction_items i
    where i.transaction_id = v_transaction_id;

    if exists (
          select 1 from public.transaction_items i
          where i.transaction_id = v_transaction_id and i.product_id is null
        ) then
      raise exception 'Replay tidak dapat diverifikasi: produk pada transaksi sebelumnya sudah tidak ada.';
    end if;

    if v_prev_count <> v_agg_count
       or v_prev_qty <> v_agg_qty
       or v_prev_payment is distinct from p_payment_method
       or v_prev_notes is distinct from p_notes
       or v_prev_discount is distinct from v_discount
       or exists (
            select 1 from public.transaction_items i
            where i.transaction_id = v_transaction_id
              and (
                (v_agg ->> i.product_id::text) is null
                or (v_agg ->> i.product_id::text)::numeric <> i.quantity
              )
          ) then
      raise exception 'request_id sudah pernah digunakan dengan data yang berbeda.';
    end if;

    return jsonb_build_object(
      'transaction_id', v_transaction_id,
      'total', v_prev_total,
      'discount', v_prev_discount,
      'item_count', v_prev_count,
      'total_quantity', v_prev_qty,
      'idempotent_replay', true
    );
  end if;

  -- ==== BACA + KUNCI PRODUK (urutan product_id — anti deadlock) ====
  for v_key in
    select k from jsonb_object_keys(v_agg) as t (k) order by k
  loop
    v_pid := v_key::uuid;
    v_qty := (v_agg ->> v_key)::numeric;

    select p.name, p.selling_price, p.is_active
      into v_name, v_price, v_active
    from public.products p
    where p.id = v_pid
      and p.business_id = v_business_id
    for update;

    if not found then
      raise exception 'Produk tidak ditemukan atau bukan milik bisnis Anda.';
    end if;

    if v_active is distinct from true then
      raise exception 'Produk yang tidak aktif tidak dapat dijual.';
    end if;

    v_names := v_names || v_name;
    v_subtotal := round(v_qty * v_price, 2);
    if v_subtotal > 999999999999.99 then
      raise exception 'Nilai item melebihi batas.';
    end if;

    v_gross := v_gross + v_subtotal;
    if v_gross > 999999999999.99 then
      raise exception 'Total transaksi melebihi batas.';
    end if;

    v_total_quantity := v_total_quantity + v_qty;
    if v_total_quantity > 9999999999.99 then
      raise exception 'Jumlah unit melebihi batas.';
    end if;

    if v_agg_count = 1 then
      v_summary_price := v_price;
    end if;
  end loop;

  if v_discount > v_gross then
    raise exception 'Diskon melebihi total belanja.';
  end if;
  v_net := v_gross - v_discount;

  if v_agg_count = 1 then
    v_title := left(v_names[1], 160);
  else
    v_title := left('Penjualan Kasir: ' || array_to_string(v_names, ', '), 160);
  end if;

  -- ================= TRANSAKSI UTAMA (atomik) =================
  insert into public.transactions (
    business_id, type, title, quantity, unit_price, total, discount,
    transacted_at, payment_method, source, notes, request_id
  ) values (
    v_business_id, 'income', v_title, v_total_quantity,
    case when v_agg_count = 1 then v_summary_price else 0 end,
    v_net, v_discount, now(), p_payment_method, 'pos', p_notes, p_request_id
  )
  on conflict (business_id, request_id) where request_id is not null
  do nothing
  returning id into v_transaction_id;

  if v_transaction_id is null then
    -- Kalah balapan dengan permintaan paralel yang sama → replay.
    select t.id, t.total, t.discount, t.payment_method, t.notes
      into v_transaction_id, v_prev_total, v_prev_discount, v_prev_payment, v_prev_notes
    from public.transactions t
    where t.business_id = v_business_id
      and t.request_id = p_request_id;

    if v_transaction_id is null then
      raise exception 'Gagal memproses permintaan. Silakan coba lagi.';
    end if;

    select count(*), coalesce(sum(i.quantity), 0)
      into v_prev_count, v_prev_qty
    from public.transaction_items i
    where i.transaction_id = v_transaction_id;

    if exists (
          select 1 from public.transaction_items i
          where i.transaction_id = v_transaction_id and i.product_id is null
        ) then
      raise exception 'Replay tidak dapat diverifikasi: produk pada transaksi sebelumnya sudah tidak ada.';
    end if;

    if v_prev_count <> v_agg_count
       or v_prev_qty <> v_agg_qty
       or v_prev_payment is distinct from p_payment_method
       or v_prev_notes is distinct from p_notes
       or v_prev_discount is distinct from v_discount
       or exists (
            select 1 from public.transaction_items i
            where i.transaction_id = v_transaction_id
              and (
                (v_agg ->> i.product_id::text) is null
                or (v_agg ->> i.product_id::text)::numeric <> i.quantity
              )
          ) then
      raise exception 'request_id sudah pernah digunakan dengan data yang berbeda.';
    end if;

    return jsonb_build_object(
      'transaction_id', v_transaction_id,
      'total', v_prev_total,
      'discount', v_prev_discount,
      'item_count', v_prev_count,
      'total_quantity', v_prev_qty,
      'idempotent_replay', true
    );
  end if;

  -- ======= STOK + ITEM (hanya untuk transaksi BARU; atomik) =======
  for v_key in
    select k from jsonb_object_keys(v_agg) as t (k) order by k
  loop
    v_pid := v_key::uuid;
    v_qty := (v_agg ->> v_key)::numeric;

    select p.name, p.selling_price, p.stock, p.unit_cost
      into v_name, v_price, v_stock, v_cost
    from public.products p
    where p.id = v_pid;

    if not found then
      raise exception 'Produk tidak ditemukan.';
    end if;

    if v_stock is not null then
      if v_stock < v_qty then
        raise exception 'Stok % tidak mencukupi (tersisa %).', v_name, v_stock;
      end if;
      update public.products
        set stock = stock - v_qty
      where id = v_pid;
    end if;

    insert into public.transaction_items (
      transaction_id, business_id, product_id,
      product_name, quantity, unit_price, total, unit_cost
    ) values (
      v_transaction_id, v_business_id, v_pid,
      v_name, v_qty, v_price, round(v_qty * v_price, 2), v_cost
    );
  end loop;

  return jsonb_build_object(
    'transaction_id', v_transaction_id,
    'total', v_net,
    'discount', v_discount,
    'item_count', v_agg_count,
    'total_quantity', v_total_quantity,
    'idempotent_replay', false
  );
end;
$$;

revoke all on function public.create_sale(uuid, text, jsonb, text, numeric)
  from public, anon;
grant execute on function public.create_sale(uuid, text, jsonb, text, numeric)
  to authenticated;

-- ---------------------------------------------------------------------
-- 3. void_sale — batalkan transaksi + kembalikan stok (atomik, idempotent)
-- ---------------------------------------------------------------------
create or replace function public.void_sale(
  p_transaction_id uuid,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner_id    uuid := auth.uid();
  v_business_id uuid;
  v_status      text;
  v_reason      text;
  v_restored    integer := 0;
  v_item        record;
begin
  if v_owner_id is null then
    raise exception 'Sesi tidak valid. Silakan login ulang.';
  end if;
  if p_transaction_id is null then
    raise exception 'ID transaksi wajib diisi.';
  end if;

  v_reason := nullif(btrim(coalesce(p_reason, '')), '');
  if v_reason is not null and char_length(v_reason) > 300 then
    raise exception 'Alasan pembatalan maksimal 300 karakter.';
  end if;

  -- Bisnis HANYA dari pemanggil (auth.uid()), bukan dari klien.
  select b.id into v_business_id
  from public.businesses b
  where b.owner_id = v_owner_id;

  if v_business_id is null then
    raise exception 'Profil bisnis belum ada.';
  end if;

  -- Kunci baris transaksi; wajib milik bisnis pemanggil.
  select t.status into v_status
  from public.transactions t
  where t.id = p_transaction_id
    and t.business_id = v_business_id
  for update;

  if not found then
    raise exception 'Transaksi tidak ditemukan.';
  end if;

  -- Idempotent: sudah void → sukses tanpa mengembalikan stok dua kali.
  if v_status = 'void' then
    return jsonb_build_object(
      'transaction_id', p_transaction_id,
      'already_void', true,
      'restored_items', 0
    );
  end if;

  -- Kembalikan stok (hanya produk yang masih ada & stoknya dilacak).
  -- Urutan product_id naik → konsisten dengan create_sale (anti deadlock).
  for v_item in
    select i.product_id, sum(i.quantity) as qty
    from public.transaction_items i
    where i.transaction_id = p_transaction_id
      and i.business_id = v_business_id
      and i.product_id is not null
    group by i.product_id
    order by i.product_id
  loop
    update public.products p
       set stock = p.stock + v_item.qty
     where p.id = v_item.product_id
       and p.business_id = v_business_id
       and p.stock is not null;
    if found then
      v_restored := v_restored + 1;
    end if;
  end loop;

  update public.transactions
     set status = 'void',
         voided_at = now(),
         void_reason = v_reason
   where id = p_transaction_id
     and business_id = v_business_id;

  return jsonb_build_object(
    'transaction_id', p_transaction_id,
    'already_void', false,
    'restored_items', v_restored
  );
end;
$$;

revoke all on function public.void_sale(uuid, text) from public, anon;
grant execute on function public.void_sale(uuid, text) to authenticated;

commit;
