import Link from "next/link";
import { AuthShell } from "@/components/auth/auth-shell";
import { ForgotPasswordForm } from "@/components/auth/password-forms";
import { SetupNotice } from "@/components/setup-notice";
import { isSupabaseConfigured } from "@/lib/supabase/config";

export const metadata = { title: "Lupa Kata Sandi" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/**
 * LUPA KATA SANDI — publik. Pengguna memasukkan email; bila terdaftar,
 * Supabase mengirim link ke /auth/callback → /atur-ulang-password.
 */
export default async function LupaPasswordPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const linkFailed = params.error === "link";
  if (!isSupabaseConfigured()) {
    return <SetupNotice />;
  }

  return (
    <AuthShell
      title="Lupa kata sandi?"
      subtitle="Masukkan email akunmu. Kami kirim link untuk membuat kata sandi baru."
      footer={
        <p>
          Sudah ingat?{" "}
          <Link href="/login" className="font-semibold text-primary-ink hover:underline">
            Kembali masuk
          </Link>
        </p>
      }
    >
      {linkFailed && (
        <div className="mb-4 rounded-xl border border-expense/20 bg-expense/5 px-4 py-3 text-sm leading-relaxed text-expense">
          Link atur ulang tidak berlaku — mungkin sudah kedaluwarsa, sudah dipakai, atau dibuka di
          browser lain. Minta link baru di bawah ini.
        </div>
      )}
      <ForgotPasswordForm />
    </AuthShell>
  );
}
