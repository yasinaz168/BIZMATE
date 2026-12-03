import { createClient as createStatelessClient } from "@supabase/supabase-js";
import { getSupabaseConfig } from "./config";

/**
 * ============================================================
 * Verifikasi kata sandi LAMA tanpa menyentuh sesi pengguna
 * ============================================================
 * Dipakai sebelum mengganti kata sandi dari Pengaturan. Pemeriksaan
 * dilakukan dengan client Supabase SEMENTARA (tanpa cookie, tanpa
 * persistSession) sehingga cookie sesi pengguna tidak berubah. Sesi
 * sementara yang terbentuk langsung dicabut (signOut scope local).
 *
 * Tetap memakai publishable key — tidak ada service_role.
 */
export type VerifyPasswordResult = "ok" | "wrong" | "rate_limited" | "error";

export async function verifyCurrentPassword(
  email: string,
  password: string
): Promise<VerifyPasswordResult> {
  const config = getSupabaseConfig();
  if (!config) return "error";

  const temp = createStatelessClient(config.url, config.key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });

  const { error } = await temp.auth.signInWithPassword({ email, password });
  if (error) {
    if (error.code === "invalid_credentials" || /invalid login credentials/i.test(error.message)) {
      return "wrong";
    }
    if (error.status === 429) return "rate_limited";
    return "error";
  }

  // Cabut sesi sementara agar tidak menumpuk di daftar sesi pengguna.
  await temp.auth.signOut({ scope: "local" }).catch(() => undefined);
  return "ok";
}
