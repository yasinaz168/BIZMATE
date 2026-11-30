import { cache } from "react";
import { createClient } from "./server";

/**
 * Helper sesi per-request (dipakai server component).
 *
 * `React.cache` menjamin tiap fungsi dijalankan SEKALI per request:
 * layout + halaman yang sama-sama membutuhkan user/bisnis tidak lagi
 * mengulang round-trip ke Supabase (getUser + query bisnis) — ini
 * penyebab utama jeda saat berpindah menu.
 *
 * Keamanan tidak berubah: getUser() tetap memvalidasi token ke server
 * Supabase, dan RLS tetap pembatas baris di database.
 */

export const getSupabase = cache(async () => createClient());

export const getCurrentUser = cache(async () => {
  const supabase = await getSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return user;
});

export const getCurrentBusiness = cache(async () => {
  const user = await getCurrentUser();
  if (!user) return null;
  const supabase = await getSupabase();
  const { data } = await supabase
    .from("businesses")
    .select("id, name, category, phone")
    .eq("owner_id", user.id)
    .maybeSingle();
  return data;
});
