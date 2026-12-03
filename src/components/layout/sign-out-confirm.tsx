"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal, useFormStatus } from "react-dom";
import { LogOut } from "lucide-react";
import { signOutAction } from "@/app/(auth)/actions";
import { cn } from "@/lib/utils";

/**
 * ============================================================
 * Konfirmasi keluar — "Apakah kamu yakin ingin keluar?"
 * ============================================================
 * Keluar tidak pernah terjadi dari satu klik: tombol pemicu hanya
 * membuka dialog ini, dan signOutAction (server action) baru dipanggil
 * dari tombol "Ya, keluar" di dalamnya.
 *
 * Dialog dirender lewat portal ke <body>: header memakai backdrop-blur,
 * yang membuat elemen `fixed` di dalamnya terpotong seukuran header.
 */

export function SignOutConfirmDialog({
  open,
  onClose,
  businessName,
}: {
  open: boolean;
  onClose: () => void;
  businessName?: string | null;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    // Fokus awal di "Batal" — aksi aman bila pengguna menekan Enter.
    cancelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-primary-deep/50 animate-fade-in"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="signout-title"
        aria-describedby="signout-desc"
        className="relative w-full max-w-sm rounded-2xl border border-line bg-surface p-6 shadow-lift animate-fade-up"
      >
        <div className="flex h-11 w-11 items-center justify-center rounded-full bg-expense/10 text-expense">
          <LogOut className="h-5 w-5" />
        </div>
        <h2 id="signout-title" className="mt-4 text-base font-bold text-foreground">
          Apakah kamu yakin ingin keluar?
        </h2>
        <p id="signout-desc" className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
          Kamu akan keluar dari {businessName ? <strong className="text-foreground">{businessName}</strong> : "akunmu"}.
          Data tetap tersimpan aman — masuk lagi kapan saja dengan email & kata sandimu.
        </p>
        <form action={signOutAction} className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            ref={cancelRef}
            type="button"
            onClick={onClose}
            className="h-10 rounded-lg border border-line bg-surface px-4 text-sm font-semibold text-foreground transition-colors hover:bg-muted"
          >
            Batal
          </button>
          <ConfirmButton />
        </form>
      </div>
    </div>,
    document.body
  );
}

function ConfirmButton() {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className={cn(
        "inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-expense px-4 text-sm font-semibold text-white transition-opacity hover:opacity-90",
        pending && "opacity-70"
      )}
    >
      <LogOut className="h-4 w-4" />
      {pending ? "Keluar…" : "Ya, keluar"}
    </button>
  );
}

/**
 * Tombol "Keluar" siap pakai (mis. di drawer & halaman Pengaturan):
 * membuka dialog konfirmasi, bukan langsung keluar.
 */
export function SignOutButton({
  className,
  label = "Keluar",
  businessName,
}: {
  className?: string;
  label?: string;
  businessName?: string | null;
}) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={className}>
        <LogOut className="h-4 w-4 shrink-0" />
        {label}
      </button>
      <SignOutConfirmDialog open={open} onClose={close} businessName={businessName} />
    </>
  );
}
