import { validateOrderDraft } from "./validate";
import type { OrderItemDraft } from "./types";

/**
 * =====================================================================
 * PEMETAAN BARIS ORDER → MODEL TAMPILAN — murni, tanpa query.
 * =====================================================================
 * parsed_items jsonb dibaca ULANG lewat validateOrderDraft: item yang
 * rusak/tidak valid tidak pernah dirender sebagai data aneh — order
 * ditandai `draftValid=false` dan UI menampilkan peringatan jujur.
 */

export interface OrderViewItem {
  title: string;
  quantity: number;
  unit_price: number;
}

export type OrderStatus = "pending" | "confirmed" | "cancelled";

export interface OrderView {
  id: string;
  customerName: string | null;
  rawMessage: string;
  items: OrderViewItem[];
  /** false = parsed_items tidak lolos validasi ulang → jangan konfirmasi */
  draftValid: boolean;
  total: number;
  paymentLabel: string;
  status: OrderStatus;
  transactionId: string | null;
  createdLabel: string;
}

const PAYMENT_LABELS: Record<string, string> = {
  cash: "Tunai",
  transfer: "Transfer",
  qris: "QRIS",
  ewallet: "E-Wallet",
};

export function orderDateLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "-";
  return new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

/** Baris `orders` mentah → model tampilan yang aman. */
export function toOrderView(row: Record<string, unknown>): OrderView {
  const status: OrderStatus =
    row.status === "confirmed" || row.status === "cancelled"
      ? row.status
      : "pending";

  // validasi ulang isi draft — item rusak → draftValid false
  const validation = validateOrderDraft({
    customer_name: typeof row.customer_name === "string" ? row.customer_name : null,
    payment_method: typeof row.payment_method === "string" ? row.payment_method : null,
    items: row.parsed_items,
  });

  const items: OrderViewItem[] = validation.valid && validation.data
    ? validation.data.items.map((it: OrderItemDraft) => ({
        title: it.title,
        quantity: it.quantity,
        unit_price: it.unit_price,
      }))
    : [];

  const payment = typeof row.payment_method === "string" ? row.payment_method : "";

  return {
    id: String(row.id ?? ""),
    customerName:
      typeof row.customer_name === "string" && row.customer_name.trim()
        ? row.customer_name
        : null,
    rawMessage: typeof row.raw_message === "string" ? row.raw_message : "",
    items,
    draftValid: validation.valid && items.length > 0,
    // total dari DB (sudah dihitung server saat insert) — BUKAN dari parsed_items
    total: Number(row.total ?? 0),
    paymentLabel: PAYMENT_LABELS[payment] ?? (payment || "—"),
    status,
    transactionId: typeof row.transaction_id === "string" ? row.transaction_id : null,
    createdLabel: orderDateLabel(String(row.created_at ?? "")),
  };
}
