"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronDown, LogOut, Mail, Phone, Settings, Store, Tag } from "lucide-react";
import { SignOutConfirmDialog } from "./sign-out-confirm";
import { cn } from "@/lib/utils";

/**
 * ============================================================
 * Menu profil toko di header
 * ============================================================
 * Klik avatar → panel profil toko (nama, kategori, telepon, email
 * pemilik) + tautan Pengaturan + tombol "Keluar". Tombol "Keluar"
 * TIDAK langsung keluar: ia membuka SignOutConfirmDialog.
 *
 * Data yang ditampilkan datang dari server (layout: getCurrentBusiness
 * + getCurrentUser), bukan dari input browser.
 */

export type ProfileMenuProps = {
  businessName?: string | null;
  category?: string | null;
  phone?: string | null;
  email?: string | null;
};

export function ProfileMenu({ businessName, category, phone, email }: ProfileMenuProps) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const name = businessName?.trim() || "Bisnismu";
  const initial = name.charAt(0).toUpperCase();

  // Tutup panel saat pindah halaman
  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  // Tutup panel bila klik di luar atau tekan Escape
  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const closeConfirm = useCallback(() => setConfirmOpen(false), []);

  const askSignOut = () => {
    setOpen(false);
    setConfirmOpen(true);
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`Profil toko ${name}`}
        className={cn(
          "flex h-9 items-center gap-2 rounded-full border border-line bg-surface pl-1.5 pr-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
          open && "bg-muted text-foreground"
        )}
      >
        <span aria-hidden="true" className="flex h-6 w-6 items-center justify-center rounded-full bg-primary-deep text-[11px] font-bold text-white">
          {initial}
        </span>
        <span className="hidden lg:inline">Profil</span>
        <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", open && "rotate-180")} />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Profil toko"
          className="absolute right-0 top-[calc(100%+8px)] z-40 w-[300px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-line bg-surface shadow-lift animate-fade-in"
        >
          {/* Identitas toko */}
          <div className="flex items-center gap-3 border-b border-line bg-muted/50 px-4 py-4">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-primary-deep text-lg font-bold text-white">
              {initial}
            </span>
            <div className="min-w-0">
              <p className="truncate text-sm font-bold text-foreground" title={name}>
                {name}
              </p>
              <p className="text-xs text-muted-foreground">Pemilik toko</p>
            </div>
          </div>

          <dl className="space-y-2.5 px-4 py-3.5 text-sm">
            <ProfileRow icon={Tag} label="Kategori" value={category} />
            <ProfileRow icon={Phone} label="Telepon" value={phone} />
            <ProfileRow icon={Mail} label="Email" value={email} />
          </dl>

          <div className="space-y-1 border-t border-line p-2">
            <Link
              href="/pengaturan"
              className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-foreground transition-colors hover:bg-muted"
            >
              <Settings className="h-4 w-4 text-muted-foreground" />
              Ubah profil toko
            </Link>
            <button
              type="button"
              onClick={askSignOut}
              className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-semibold text-expense transition-colors hover:bg-expense/5"
            >
              <LogOut className="h-4 w-4" />
              Keluar
            </button>
          </div>
        </div>
      )}

      <SignOutConfirmDialog open={confirmOpen} onClose={closeConfirm} businessName={name} />
    </div>
  );
}

function ProfileRow({
  icon: Icon,
  label,
  value,
}: {
  icon: typeof Store;
  label: string;
  value?: string | null;
}) {
  return (
    <div className="flex items-start gap-2.5">
      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0">
        <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</dt>
        <dd className="truncate font-medium text-foreground" title={value ?? undefined}>
          {value?.trim() || "—"}
        </dd>
      </div>
    </div>
  );
}
