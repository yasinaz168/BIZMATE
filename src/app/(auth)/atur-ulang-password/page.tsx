import Link from "next/link";
import { AuthShell } from "@/components/auth/auth-shell";
import { ResetPasswordForm } from "@/components/auth/password-forms";
import { SetupNotice } from "@/components/setup-notice";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";
import { isFreshRecoverySession, RECOVERY_EXPIRED_MESSAGE } from "@/lib/auth/password";

export const metadata = { title: "Atur Ulang Kata Sandi" };
export const dynamic = "force-dynamic";

/**
 * ATUR ULANG KATA SANDI — hanya dari link email "Lupa kata sandi".
 * Sesi login biasa melihat pesan "link tidak berlaku" (form tidak
 * ditampilkan); server action memeriksa ulang hal yang sama.
 */
export default async function AturUlangPasswordPage() {
  if (!isSupabaseConfigured()) {
    return <SetupNotice />;
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();
  const claims = error ? null : data?.claims;
  const allowed = Boolean(
    claims && isFreshRecoverySession(claims.amr, Math.floor(Date.now() / 1000))
  );

  return (
    <AuthShell
      title="Buat kata sandi baru"
      subtitle={
        allowed && typeof claims?.email === "string"
          ? `Untuk akun ${claims.email}.`
          : "Atur ulang kata sandi akun BIZMATE-mu."
      }
      footer={
        <p>
          <Link href="/login" className="font-semibold text-primary-ink hover:underline">
            Kembali ke halaman masuk
          </Link>
        </p>
      }
    >
      {allowed ? (
        <ResetPasswordForm />
      ) : (
        <div className="space-y-4">
          <div className="rounded-xl border border-expense/20 bg-expense/5 px-4 py-3 text-sm leading-relaxed text-expense">
            {RECOVERY_EXPIRED_MESSAGE}
          </div>
          <Link
            href="/lupa-password"
            className="inline-flex h-11 w-full items-center justify-center rounded-lg bg-primary px-4 text-sm font-semibold text-white hover:opacity-90"
          >
            Minta link baru
          </Link>
        </div>
      )}
    </AuthShell>
  );
}
