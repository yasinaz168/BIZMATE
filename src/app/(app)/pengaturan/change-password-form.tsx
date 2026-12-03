"use client";

import { useActionState, useEffect, useRef } from "react";
import Link from "next/link";
import { KeyRound, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FormMessages, PasswordField } from "@/components/auth/password-forms";
import { changePasswordAction, type SettingsFormState } from "./actions";

/**
 * Form ganti kata sandi di Pengaturan — wajib kata sandi lama.
 * Lupa kata sandi lama → tautan ke alur reset lewat email.
 */
export function ChangePasswordForm() {
  const [state, formAction, pending] = useActionState<SettingsFormState | null, FormData>(
    changePasswordAction,
    null
  );
  const formRef = useRef<HTMLFormElement>(null);

  // Kosongkan isian setelah berhasil — kata sandi tidak dibiarkan di layar.
  useEffect(() => {
    if (state?.success) formRef.current?.reset();
  }, [state]);

  return (
    <form ref={formRef} className="space-y-4" action={formAction}>
      <PasswordField
        id="current-password"
        label="Kata sandi lama"
        autoComplete="current-password"
        placeholder="Kata sandi yang dipakai sekarang"
        disabled={pending}
      />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <PasswordField
          id="new-password"
          label="Kata sandi baru"
          autoComplete="new-password"
          placeholder="Minimal 8 karakter"
          disabled={pending}
        />
        <PasswordField
          id="confirm-password"
          label="Ulangi kata sandi baru"
          autoComplete="new-password"
          placeholder="Ketik ulang"
          disabled={pending}
        />
      </div>

      <FormMessages state={state} />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link href="/lupa-password" className="text-sm font-semibold text-primary-ink hover:underline">
          Lupa kata sandi lama?
        </Link>
        <Button type="submit" disabled={pending}>
          {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
          Ganti kata sandi
        </Button>
      </div>
    </form>
  );
}
