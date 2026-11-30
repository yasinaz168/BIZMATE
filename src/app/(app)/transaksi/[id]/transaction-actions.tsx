"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Ban, CircleAlert, Loader2, Printer } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { voidSaleAction } from "./actions";

/**
 * Aksi di halaman detail transaksi: lihat struk + batalkan (void).
 * Pembatalan butuh konfirmasi eksplisit (dua langkah) dan alasan opsional.
 */
export function TransactionActions({
  id,
  canVoid,
  hasStockEffect,
}: {
  id: string;
  canVoid: boolean;
  hasStockEffect: boolean;
}) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit() {
    setError(null);
    startTransition(async () => {
      const res = await voidSaleAction(id, reason);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setConfirming(false);
      router.refresh();
    });
  }

  return (
    <section className="rounded-2xl border border-line bg-surface p-5 shadow-card">
      <div className="flex flex-wrap items-center gap-2">
        <Link
          href={`/struk/${id}`}
          target="_blank"
          className={buttonVariants({ variant: "outline", size: "sm" })}
        >
          <Printer />
          Struk / Cetak
        </Link>
        {canVoid && !confirming && (
          <Button
            variant="ghost"
            size="sm"
            className="text-expense hover:bg-expense/10 hover:text-expense"
            onClick={() => setConfirming(true)}
          >
            <Ban />
            Batalkan transaksi
          </Button>
        )}
      </div>

      {confirming && (
        <div className="mt-4 space-y-3 rounded-xl border border-expense/30 bg-expense/5 p-4">
          <p className="text-sm font-semibold text-expense">Batalkan transaksi ini?</p>
          <p className="text-xs leading-relaxed text-muted-foreground">
            Transaksi ditandai <strong>Dibatalkan</strong> dan tidak dihitung di laporan.
            {hasStockEffect && " Stok produk akan dikembalikan otomatis."} Data tidak dihapus —
            tetap tersimpan sebagai riwayat.
          </p>
          <Textarea
            rows={2}
            maxLength={300}
            value={reason}
            disabled={pending}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Alasan (opsional) — mis. salah input / pelanggan batal"
          />
          {error && (
            <p role="alert" className="flex items-start gap-2 text-xs text-expense">
              <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {error}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button variant="destructive" size="sm" onClick={submit} disabled={pending}>
              {pending && <Loader2 className="animate-spin" />}
              Ya, batalkan
            </Button>
            <Button variant="outline" size="sm" onClick={() => setConfirming(false)} disabled={pending}>
              Tidak jadi
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
