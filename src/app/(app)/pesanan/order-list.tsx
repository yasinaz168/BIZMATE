"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CircleCheck, CircleX, Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { formatIDR } from "@/lib/format";
import type { OrderView } from "@/lib/orders/view";
import {
  cancelOrderAction,
  confirmOrderAction,
  type OrderActionResult,
} from "./actions";

/**
 * Daftar pesanan — konfirmasi/batal lewat server action.
 *
 * - Hanya order 'pending' yang bisa dikonfirmasi/dibatalkan.
 * - Confirm membuat transaksi income (source 'ai_order') — idempotent:
 *   klik ganda/retry tidak menggandakan transaksi.
 * - Order dengan draftValid=false tidak bisa dikonfirmasi (data rusak).
 */

const STATUS_META: Record<OrderView["status"], { label: string; variant: "orange" | "income" | "muted" }> = {
  pending: { label: "Menunggu", variant: "orange" },
  confirmed: { label: "Terkonfirmasi", variant: "income" },
  cancelled: { label: "Dibatalkan", variant: "muted" },
};

export function OrderList({ orders }: { orders: OrderView[] }) {
  const router = useRouter();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Record<string, { kind: "ok" | "err"; text: string }>>({});

  async function run(orderId: string, action: "confirm" | "cancel") {
    if (busyId) return;
    setBusyId(orderId);
    setFeedback((f) => ({ ...f, [orderId]: { kind: "ok", text: "Memproses…" } }));
    try {
      const result: OrderActionResult =
        action === "confirm" ? await confirmOrderAction(orderId) : await cancelOrderAction(orderId);

      if (result.status === "confirmed") {
        setFeedback((f) => ({
          ...f,
          [orderId]: {
            kind: "ok",
            text: `Transaksi tersimpan (${formatIDR(result.total)}).`,
          },
        }));
        router.refresh();
      } else if (result.status === "already_confirmed") {
        setFeedback((f) => ({ ...f, [orderId]: { kind: "ok", text: "Sudah pernah dikonfirmasi." } }));
        router.refresh();
      } else if (result.status === "cancelled" || result.status === "already_cancelled") {
        setFeedback((f) => ({ ...f, [orderId]: { kind: "ok", text: "Pesanan dibatalkan." } }));
        router.refresh();
      } else if (result.status === "error") {
        setFeedback((f) => ({ ...f, [orderId]: { kind: "err", text: result.message } }));
      } else {
        setFeedback((f) => ({ ...f, [orderId]: { kind: "err", text: "Pesanan tidak ditemukan." } }));
      }
    } catch {
      setFeedback((f) => ({ ...f, [orderId]: { kind: "err", text: "Gagal memproses. Coba lagi." } }));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <ul className="space-y-4">
      {orders.map((order) => {
        const meta = STATUS_META[order.status];
        const note = feedback[order.id];
        return (
          <li
            key={order.id}
            className="rounded-2xl border border-line bg-surface p-4 shadow-card sm:p-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold">
                  {order.customerName ? `Customer: ${order.customerName}` : "Tanpa nama customer"}
                </p>
                <p className="text-xs text-muted-foreground">
                  {order.createdLabel} · {order.items.length} item · {order.paymentLabel}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Badge variant={meta.variant}>{meta.label}</Badge>
                <span className="text-base font-bold tabular-nums text-foreground">
                  {formatIDR(order.total)}
                </span>
              </div>
            </div>

            {/* rincian item */}
            <ul className="mt-3 space-y-1 text-sm">
              {order.items.map((item, i) => (
                <li key={`${order.id}-${i}`} className="flex items-baseline justify-between gap-3">
                  <span className="min-w-0 truncate text-foreground">
                    {item.quantity}× {item.title}
                  </span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">
                    {formatIDR(item.unit_price)}
                  </span>
                </li>
              ))}
              {!order.draftValid && (
                <li className="text-xs text-expense">
                  Isi draf tidak valid — pesanan tidak bisa dikonfirmasi.
                </li>
              )}
            </ul>

            {/* pesan asli customer */}
            <details className="mt-3">
              <summary className="cursor-pointer text-xs text-muted-foreground hover:text-foreground">
                Lihat pesan asli
              </summary>
              <p className="mt-1.5 whitespace-pre-wrap rounded-lg bg-muted/60 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
                {order.rawMessage}
              </p>
            </details>

            {note && (
              <p
                role="status"
                className={`mt-3 text-xs font-medium ${note.kind === "ok" ? "text-primary-ink" : "text-expense"}`}
              >
                {note.text}
              </p>
            )}

            {/* aksi */}
            <div className="mt-4 flex flex-wrap items-center gap-2">
              {order.status === "pending" && (
                <>
                  <Button
                    size="sm"
                    disabled={busyId !== null || !order.draftValid}
                    onClick={() => void run(order.id, "confirm")}
                  >
                    {busyId === order.id ? <Loader2 className="animate-spin" /> : <CircleCheck />}
                    Konfirmasi → Transaksi
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busyId !== null}
                    onClick={() => void run(order.id, "cancel")}
                  >
                    <CircleX />
                    Batalkan
                  </Button>
                </>
              )}
              {order.status === "confirmed" && !order.transactionId && (
                // Proses konfirmasi sebelumnya terputus sebelum transaksi
                // tertaut — konfirmasi ulang aman (idempotent, self-heal).
                <Button
                  size="sm"
                  disabled={busyId !== null || !order.draftValid}
                  onClick={() => void run(order.id, "confirm")}
                >
                  {busyId === order.id ? <Loader2 className="animate-spin" /> : <CircleCheck />}
                  Selesaikan Konfirmasi
                </Button>
              )}
              {order.status === "confirmed" && order.transactionId && (
                <Link
                  href={`/transaksi/${encodeURIComponent(order.transactionId)}`}
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                >
                  Lihat Transaksi
                </Link>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
