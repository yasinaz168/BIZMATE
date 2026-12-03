/**
 * ============================================================
 * Aturan kata sandi — logika murni (bisa diuji tanpa Supabase)
 * ============================================================
 * Dipakai oleh:
 * - Ganti kata sandi di Pengaturan (wajib kata sandi lama).
 * - Atur ulang kata sandi dari link email "Lupa kata sandi".
 */

export const PASSWORD_MIN = 8;
/** Batas atas wajar — Supabase/bcrypt hanya memakai 72 byte pertama. */
export const PASSWORD_MAX = 72;

/** Halaman tujuan link "Lupa kata sandi" (setelah /auth/callback). */
export const RESET_PASSWORD_PATH = "/atur-ulang-password";

export const RECOVERY_EXPIRED_MESSAGE =
  "Link atur ulang kata sandi sudah tidak berlaku. Minta link baru dari halaman Lupa kata sandi.";

/** Masa berlaku sesi pemulihan untuk mengatur ulang kata sandi. */
export const RECOVERY_MAX_AGE_SECONDS = 30 * 60;

/**
 * Validasi kata sandi baru + konfirmasinya. Bila `current` diberikan
 * (ganti dari Pengaturan), kata sandi baru tidak boleh sama dengan lama.
 * Mengembalikan pesan error Bahasa Indonesia, atau null bila valid.
 */
export function validateNewPassword(
  next: string,
  confirm: string,
  current?: string
): string | null {
  if (next.length < PASSWORD_MIN) return `Kata sandi baru minimal ${PASSWORD_MIN} karakter.`;
  if (new TextEncoder().encode(next).length > PASSWORD_MAX) {
    return `Kata sandi baru maksimal ${PASSWORD_MAX} karakter.`;
  }
  if (next.trim().length === 0) return "Kata sandi baru tidak boleh hanya spasi.";
  if (next !== confirm) return "Konfirmasi kata sandi baru tidak sama.";
  if (current !== undefined && next === current) {
    return "Kata sandi baru harus berbeda dari kata sandi lama.";
  }
  return null;
}

type AmrEntry = { method?: unknown; timestamp?: unknown } | string;

/**
 * ============================================================
 * Apakah sesi ini berasal dari link "Lupa kata sandi"?
 * ============================================================
 * Link reset dari email ditukar menjadi sesi biasa. Tanpa pemeriksaan ini
 * SIAPA PUN yang sedang login (mis. orang lain memakai HP yang lupa
 * di-logout) bisa membuka /atur-ulang-password dan mengganti kata sandi
 * TANPA kata sandi lama — melewati verifikasi di Pengaturan.
 *
 * Supabase mencatat cara masuk di klaim JWT `amr` (terverifikasi lewat
 * getClaims). Link pemulihan menghasilkan method "recovery" + timestamp.
 * Sesi hanya diterima bila method itu ada DAN masih baru.
 */
export function isFreshRecoverySession(
  amr: readonly AmrEntry[] | null | undefined,
  nowSeconds: number,
  maxAgeSeconds: number = RECOVERY_MAX_AGE_SECONDS
): boolean {
  if (!Array.isArray(amr)) return false;
  return amr.some((entry) => {
    if (typeof entry === "string" || entry === null || typeof entry !== "object") return false;
    if (entry.method !== "recovery") return false;
    const ts = entry.timestamp;
    if (typeof ts !== "number" || !Number.isFinite(ts)) return false;
    const age = nowSeconds - ts;
    return age >= -60 && age <= maxAgeSeconds;
  });
}
