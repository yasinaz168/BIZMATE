"use client";

import { useActionState, useState } from "react";
import { CircleAlert, CircleCheck, Eye, EyeOff, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  requestPasswordResetAction,
  resetPasswordAction,
  type AuthFormState,
} from "@/app/(auth)/actions";

/**
 * Formulir "Lupa kata sandi" & "Atur ulang kata sandi".
 * Validasi di browser hanya UX — server action memvalidasi ulang.
 */

export function ForgotPasswordForm() {
  const [state, formAction, pending] = useActionState<AuthFormState | null, FormData>(
    requestPasswordResetAction,
    null
  );

  return (
    <form className="space-y-4" action={formAction}>
      <div className="space-y-1.5">
        <Label htmlFor="email">Email akun</Label>
        <Input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          placeholder="nama@contoh.com"
          required
          disabled={pending}
        />
      </div>

      <FormMessages state={state} />

      <Button type="submit" size="lg" disabled={pending} className="w-full">
        {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
        Kirim link atur ulang
      </Button>
    </form>
  );
}

export function ResetPasswordForm() {
  const [state, formAction, pending] = useActionState<AuthFormState | null, FormData>(
    resetPasswordAction,
    null
  );

  return (
    <form className="space-y-4" action={formAction}>
      <PasswordField
        id="password"
        label="Kata sandi baru"
        autoComplete="new-password"
        placeholder="Minimal 8 karakter"
        disabled={pending}
      />
      <PasswordField
        id="confirm-password"
        label="Ulangi kata sandi baru"
        autoComplete="new-password"
        placeholder="Ketik ulang kata sandi baru"
        disabled={pending}
      />

      <FormMessages state={state} />

      <Button type="submit" size="lg" disabled={pending} className="w-full">
        {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
        Simpan kata sandi baru
      </Button>
    </form>
  );
}

/** Input kata sandi dengan tombol tampil/sembunyikan. */
export function PasswordField({
  id,
  label,
  autoComplete,
  placeholder,
  disabled,
}: {
  id: string;
  label: string;
  autoComplete: "current-password" | "new-password";
  placeholder?: string;
  disabled?: boolean;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <div className="relative">
        <Input
          id={id}
          name={id}
          type={visible ? "text" : "password"}
          autoComplete={autoComplete}
          placeholder={placeholder}
          required
          minLength={autoComplete === "new-password" ? 8 : undefined}
          maxLength={72}
          disabled={disabled}
          className="pr-11"
        />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? "Sembunyikan kata sandi" : "Tampilkan kata sandi"}
          aria-pressed={visible}
          className="absolute inset-y-0 right-0 flex w-11 items-center justify-center text-muted-foreground hover:text-foreground"
        >
          {visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </button>
      </div>
    </div>
  );
}

export function FormMessages({ state }: { state: { error?: string; success?: string } | null }) {
  return (
    <>
      {state?.error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-expense/20 bg-expense/5 px-4 py-3 text-sm leading-relaxed text-expense"
        >
          <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{state.error}</span>
        </div>
      )}
      {state?.success && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-primary/20 bg-primary/5 px-4 py-3 text-sm leading-relaxed text-primary-ink"
        >
          <CircleCheck className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{state.success}</span>
        </div>
      )}
    </>
  );
}
