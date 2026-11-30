-- =====================================================================
-- BIZMATE — MIGRATION 00009
-- Edit & kirim ulang pesan chat: DELETE ai_messages milik sendiri
-- =====================================================================
-- Fitur: pengguna mengedit pesan yang sudah terkirim, lalu mengirim
-- ulang. Server menghapus pesan itu beserta seluruh balasan SETELAHNYA
-- (bukan mengubah isi baris), lalu menyimpan pesan baru + balasan baru.
-- Transaksi yang sudah disimpan TIDAK terpengaruh — tidak ada FK dari
-- transactions ke ai_messages.
--
-- 00007 sengaja tidak memberi DELETE pada ai_messages (riwayat dianggap
-- tidak bisa diubah). Migration ini membuka DELETE saja, dibatasi RLS
-- ke percakapan milik bisnis pengguna. UPDATE tetap tidak di-grant:
-- isi pesan tidak diubah di tempat.
--
-- Idempotent: DROP POLICY IF EXISTS + CREATE, GRANT set-semantik.
-- Prasyarat fail-fast: tabel ai_messages + fungsi is_conversation_owner.
-- Cara menjalankan: Supabase Dashboard → SQL Editor → paste → Run
-- (TIDAK via `supabase db push`).
-- =====================================================================

begin;

do $$
begin
  if to_regclass('public.ai_messages') is null then
    raise exception
      'Prasyarat belum terpenuhi: tabel public.ai_messages belum ada. Jalankan 00001_core_schema.sql terlebih dahulu.';
  end if;
  if to_regprocedure('public.is_conversation_owner(uuid)') is null then
    raise exception
      'Prasyarat belum terpenuhi: fungsi public.is_conversation_owner(uuid) belum ada. Jalankan 00001_core_schema.sql terlebih dahulu.';
  end if;
end;
$$;

grant delete on table public.ai_messages to authenticated;

drop policy if exists "ai_messages_delete_own" on public.ai_messages;
create policy "ai_messages_delete_own" on public.ai_messages
  for delete
  to authenticated
  using (public.is_conversation_owner(conversation_id));

commit;
