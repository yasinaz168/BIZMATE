"use server";

import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { translateAuthError } from "@/lib/auth-errors";
import { safeInternalPath } from "@/lib/utils";
import { checkRateLimit } from "@/lib/rate-limit";
import { logAppError } from "@/lib/server-log";
import {
  isFreshRecoverySession,
  RECOVERY_EXPIRED_MESSAGE,
  RESET_PASSWORD_PATH,
  validateNewPassword,
} from "@/lib/auth/password";

async function getOrigin(): Promise<string> {
  const h = await headers();
  const origin = h.get("origin");
  if (origin) return origin;
  const host = h.get("host");
  if (host) return `https://${host}`;
  return process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
}

/**
 * Server actions untuk autentikasi.
 * - Semua validasi ulang di SERVER (jangan percai validasi browser saja).
 * - redirect() hanya diarahkan jika proses sukses.
 */

export type AuthFormState = {
  error?: string;
  success?: string;
};

/** Path tujuan setelah login. Selalu path internal yang aman ("/..."),
 *  bukan URL luar — memakai safeInternalPath (proteksi open redirect). */
function safeNextPath(raw: FormDataEntryValue | null): string {
  return safeInternalPath(raw, "/dashboard");
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function signUpAction(
  _prevState: AuthFormState | null,
  formData: FormData
): Promise<AuthFormState> {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");
  const confirm = String(formData.get("confirm-password") ?? "");
  const fullName = String(formData.get("name") ?? "").trim();

  // Validasi server-side — meskipun browser sudah memvalidasi
  if (fullName.length < 2) {
    return { error: "Nama lengkap minimal 2 karakter." };
  }
  if (!EMAIL_RE.test(email)) {
    return { error: "Format email tidak valid." };
  }
  if (password.length < 8) {
    return { error: "Kata sandi minimal 8 karakter." };
  }
  if (password !== confirm) {
    return { error: "Konfirmasi kata sandi tidak sama." };
  }

  const supabase = await createClient();
  const origin = await getOrigin();

  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      data: { full_name: fullName },
      // Supabase memerlukan redirect URL absolut yang terdaftar di URL Configuration
      emailRedirectTo: `${origin}/auth/callback?next=/onboarding`,
    },
  });

  if (error) {
    console.error("[signUpAction] Supabase error:", error.message, error.status);
    return { error: translateAuthError(error.message) };
  }

  // Email confirmation ON → tidak ada session; minta pengguna cek email
  if (!data.session) {
    return {
      success:
        "Hampir selesai! Kami mengirim email verifikasi. Buka emailnya, lalu masuk lagi di sini.",
    };
  }

  // Email confirmation OFF → langsung ke onboarding
  redirect("/onboarding");
}

export async function signInAction(
  _prevState: AuthFormState | null,
  formData: FormData
): Promise<AuthFormState> {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");

  if (!EMAIL_RE.test(email)) {
    return { error: "Format email tidak valid." };
  }
  if (!password) {
    return { error: "Kata sandi wajib diisi." };
  }

  const supabase = await createClient();

  const { error } = await supabase.auth.signInWithPassword({ email, password });

  if (error) {
    return { error: translateAuthError(error.message) };
  }

  // redirect melempar NEXT_REDIRECT — target dihitung dari form
  redirect(safeNextPath(formData.get("next")));
}

/**
 * ============================================================
 * Lupa kata sandi — kirim link atur ulang ke email
 * ============================================================
 * - Jawaban SELALU sama ("bila email terdaftar …") agar halaman ini
 *   tidak bisa dipakai untuk menebak email mana yang punya akun.
 * - Link mengarah ke /auth/callback (PKCE) lalu /atur-ulang-password.
 *   Kode verifier disimpan di cookie browser ini → link harus dibuka
 *   di browser yang sama.
 * - Rate limit scope "password" per email (+ batas bawaan Supabase).
 */
const RESET_SENT_MESSAGE =
  "Bila email itu terdaftar, kami sudah mengirim link untuk mengatur ulang kata sandi. " +
  "Cek kotak masuk (atau folder spam), lalu buka link-nya di browser ini.";

export async function requestPasswordResetAction(
  _prevState: AuthFormState | null,
  formData: FormData
): Promise<AuthFormState> {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  if (!EMAIL_RE.test(email)) {
    return { error: "Format email tidak valid." };
  }

  const limit = await checkRateLimit("password", `reset:${email}`);
  if (!limit.allowed) {
    return { error: "Terlalu sering meminta link. Tunggu beberapa menit lalu coba lagi." };
  }

  const supabase = await createClient();
  const origin = await getOrigin();
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${origin}/auth/callback?next=${RESET_PASSWORD_PATH}`,
  });

  if (error) {
    // Batas kirim email Supabase boleh disampaikan; error lain tidak
    // dibocorkan (bisa mengungkap ada/tidaknya akun).
    if (error.code === "over_email_send_rate_limit" || error.status === 429) {
      return { error: translateAuthError("over_email_send_rate_limit") };
    }
    logAppError("auth/actions: resetPasswordForEmail", error);
  }

  return { success: RESET_SENT_MESSAGE };
}

/**
 * ============================================================
 * Atur ulang kata sandi (dari link email)
 * ============================================================
 * HANYA untuk sesi yang lahir dari link pemulihan (klaim `amr` method
 * "recovery", ≤ 30 menit, diverifikasi getClaims). Sesi login biasa
 * DITOLAK — mengganti kata sandi dari sesi biasa wajib lewat Pengaturan
 * dengan kata sandi lama.
 * Setelah berhasil: semua sesi dikeluarkan, pengguna masuk ulang.
 */
export async function resetPasswordAction(
  _prevState: AuthFormState | null,
  formData: FormData
): Promise<AuthFormState> {
  const next = String(formData.get("password") ?? "");
  const confirm = String(formData.get("confirm-password") ?? "");

  const supabase = await createClient();
  const { data: claimsData, error: claimsError } = await supabase.auth.getClaims();
  const claims = claimsError ? null : claimsData?.claims;
  if (!claims || !isFreshRecoverySession(claims.amr, Math.floor(Date.now() / 1000))) {
    return { error: RECOVERY_EXPIRED_MESSAGE };
  }

  const invalid = validateNewPassword(next, confirm);
  if (invalid) return { error: invalid };

  const { error } = await supabase.auth.updateUser({ password: next });
  if (error) {
    if (error.code === "same_password") {
      return { error: "Kata sandi baru harus berbeda dari kata sandi lama." };
    }
    if (error.code === "weak_password") return { error: translateAuthError("weak_password") };
    logAppError("auth/actions: reset password", error);
    return { error: "Gagal menyimpan kata sandi baru. Coba lagi beberapa saat." };
  }

  // Keluarkan semua perangkat — termasuk yang mungkin dipakai orang lain.
  await supabase.auth.signOut({ scope: "global" });
  redirect("/login?reset=success");
}

export async function signOutAction(): Promise<void> {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
