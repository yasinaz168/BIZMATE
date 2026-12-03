"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { verifyCurrentPassword } from "@/lib/supabase/verify-password";
import { validateNewPassword } from "@/lib/auth/password";
import { checkRateLimit } from "@/lib/rate-limit";
import { logAppError } from "@/lib/server-log";

export type SettingsFormState = {
  error?: string;
  success?: string;
};

/**
 * Simpan perubahan profil bisnis.
 * RLS menjamin hanya baris milik auth.uid() yang bisa ter-update.
 */
export async function updateBusinessAction(
  _prevState: SettingsFormState | null,
  formData: FormData
): Promise<SettingsFormState> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { error: "Sesi berakhir. Silakan login ulang." };
  }

  const name = String(formData.get("name") ?? "").trim();
  const category = String(formData.get("category") ?? "").trim();
  const description = String(formData.get("description") ?? "").trim();
  const productType = String(formData.get("product_type") ?? "").trim();
  const phone = String(formData.get("phone") ?? "").trim();

  if (name.length < 2 || name.length > 120) {
    return { error: "Nama bisnis wajib di isi (2–120 karakter)." };
  }
  if (category.length === 0) {
    return { error: "Pilih kategori bisnis." };
  }

  // Update nama pemilik di profile (memudahkan greeting & identitas)
  const { error: profileError } = await supabase
    .from("profiles")
    .update({ phone: phone || null })
    .eq("id", user.id);
  if (profileError) {
    return { error: "Gagal menyimpan profil pemilik." };
  }

  const { error: businessError } = await supabase
    .from("businesses")
    .update({
      name,
      category,
      description: description || null,
      product_type: productType || null,
      phone: phone || null,
    })
    .eq("owner_id", user.id);

  if (businessError) {
    return { error: "Gagal menyimpan profil bisnis." };
  }

  // Refresh header, sidebar, dan halaman ini dengan data baru
  revalidatePath("/", "layout");
  revalidatePath("/pengaturan");

  return { success: "Profil bisnis berhasil disimpan." };
}

/**
 * ============================================================
 * Ganti kata sandi — WAJIB kata sandi lama
 * ============================================================
 * Mencegah orang lain yang kebetulan memegang perangkat yang masih login
 * mengganti kata sandi (lalu mengambil alih akun).
 * 1. Sesi divalidasi (getUser), rate limit scope "password" per user.
 * 2. Kata sandi lama dicek lewat client sementara (verifyCurrentPassword)
 *    — cookie sesi tidak disentuh.
 * 3. updateUser({ password }) lalu perangkat LAIN dikeluarkan
 *    (signOut scope "others"); perangkat ini tetap masuk.
 * Pesan error Bahasa Indonesia tanpa detail internal; kata sandi tidak
 * pernah dicatat di log.
 */
export async function changePasswordAction(
  _prevState: SettingsFormState | null,
  formData: FormData
): Promise<SettingsFormState> {
  const current = String(formData.get("current-password") ?? "");
  const next = String(formData.get("new-password") ?? "");
  const confirm = String(formData.get("confirm-password") ?? "");

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user || !user.email) {
    return { error: "Sesi berakhir. Silakan login ulang." };
  }

  if (!current) return { error: "Masukkan kata sandi lama." };
  const invalid = validateNewPassword(next, confirm, current);
  if (invalid) return { error: invalid };

  const limit = await checkRateLimit("password", user.id);
  if (!limit.allowed) {
    return { error: "Terlalu banyak percobaan. Tunggu beberapa menit lalu coba lagi." };
  }

  const verified = await verifyCurrentPassword(user.email, current);
  if (verified === "wrong") return { error: "Kata sandi lama salah." };
  if (verified === "rate_limited") {
    return { error: "Terlalu banyak percobaan. Tunggu beberapa menit lalu coba lagi." };
  }
  if (verified !== "ok") {
    return { error: "Gagal memeriksa kata sandi lama. Coba lagi beberapa saat." };
  }

  const { error } = await supabase.auth.updateUser({ password: next, current_password: current });
  if (error) {
    if (error.code === "same_password") {
      return { error: "Kata sandi baru harus berbeda dari kata sandi lama." };
    }
    if (error.code === "weak_password") {
      return { error: "Kata sandi baru terlalu lemah. Gunakan kombinasi huruf dan angka." };
    }
    if (error.code === "reauthentication_needed") {
      return { error: "Demi keamanan, keluar lalu masuk lagi sebelum mengganti kata sandi." };
    }
    logAppError("pengaturan/actions: ganti kata sandi", error);
    return { error: "Gagal mengganti kata sandi. Coba lagi beberapa saat." };
  }

  // Perangkat lain (yang mungkin dipakai orang lain) dikeluarkan.
  const { error: othersError } = await supabase.auth.signOut({ scope: "others" });
  if (othersError) logAppError("pengaturan/actions: keluarkan sesi lain", othersError);

  return {
    success:
      "Kata sandi berhasil diganti. Perangkat lain yang masih masuk sudah dikeluarkan otomatis.",
  };
}
