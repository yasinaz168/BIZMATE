import { formatIDR } from "@/lib/format";
import { jakartaTodayISO } from "@/lib/time";
import type { ValidatedOrderDraft } from "./types";

/**
 * =====================================================================
 * PEMBANGUN TRANSAKSI DARI ORDER — murni, tanpa DB (mudah diuji).
 * =====================================================================
 * Dipakai server action konfirmasi: order 'pending' → SATU transaksi
 * income (source 'ai_order'). Rincian item disimpan di `notes` karena
 * tabel transactions tidak punya relasi items untuk jalur non-POS.
 */

const MAX_TITLE = 160;
const MAX_NOTES = 500;

/** Judul transaksi dari draft order (pola judul transaksi yang ada). */
export function buildOrderTransactionTitle(draft: ValidatedOrderDraft): string {
  const first = draft.items[0]?.title ?? "pesanan";
  const extra =
    draft.items.length > 1 ? ` +${draft.items.length - 1} item` : "";
  const base = draft.customer_name
    ? `Pesanan ${draft.customer_name}`
    : `Penjualan ${first}${extra}`;
  return base.slice(0, MAX_TITLE);
}

/** Catatan transaksi: rincian item + customer (dipotong 500). */
export function buildOrderTransactionNotes(draft: ValidatedOrderDraft): string {
  const itemText = draft.items
    .map((it) => `${it.quantity}× ${it.title} @ ${formatIDR(it.unit_price)}`)
    .join("; ");
  const customer = draft.customer_name ? ` Customer: ${draft.customer_name}.` : "";
  const text = `Order customer — ${itemText}.${customer}`;
  return text.length > MAX_NOTES ? `${text.slice(0, MAX_NOTES - 1)}…` : text;
}

/**
 * Payload transaksi untuk insert — semua nilai final di server:
 * total = draft.total (sudah divalidasi), transacted_at = hari ini WIB.
 */
export function buildOrderTransactionPayload(
  draft: ValidatedOrderDraft,
  businessId: string,
  orderId: string
): Record<string, unknown> {
  return {
    business_id: businessId,
    type: "income",
    title: buildOrderTransactionTitle(draft),
    quantity: 1,
    unit_price: draft.total,
    total: draft.total,
    // tengah hari WIB — konsisten dengan validator transaksi AI/manual
    transacted_at: new Date(`${jakartaTodayISO()}T12:00:00+07:00`).toISOString(),
    // payment_method NOT NULL di tabel; null → 'cash' (diumumkan di UI)
    payment_method: draft.payment_method ?? "cash",
    source: "ai_order",
    status: "completed",
    notes: buildOrderTransactionNotes(draft),
    request_id: orderId, // id order = kunci idempotency konversi
  };
}
