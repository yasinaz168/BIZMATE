import { formatIDR } from "@/lib/format";
import type { OcrField, ReceiptItem } from "./types";

/**
 * Helper tampilan draft nota (murni, dipakai UI scanner & diuji).
 */

/** Batas kolom notes transaksi (manual-validate & validateTransaction) */
export const NOTES_MAX = 500;

/** Nilai field yang boleh dipakai untuk mengisi form (bukan "unread") */
export function usableValue<T>(f: OcrField<T> | undefined): T | null {
  return f && f.status !== "unread" ? f.value : null;
}

export function needsReview(f: OcrField<unknown> | undefined): boolean {
  return f?.status === "needs_review";
}

/**
 * Ringkasan item untuk kolom catatan transaksi, mis.
 * "Rincian nota: 2x Gula Pasir (Rp30.000); Minyak 1L (Rp18.000)".
 * Dipotong rapi ≤ NOTES_MAX karakter. Item tanpa nama dilewati.
 */
export function buildItemsNote(items: ReceiptItem[]): string {
  const parts: string[] = [];
  for (const it of items) {
    const name = usableValue(it.name);
    if (!name) continue;
    const qty = usableValue(it.quantity);
    const total = usableValue(it.total);
    const qtyLabel = qty !== null && qty !== 1 ? `${String(qty).replace(".", ",")}x ` : "";
    parts.push(`${qtyLabel}${name}${total !== null ? ` (${formatIDR(total)})` : ""}`);
  }
  if (parts.length === 0) return "";

  const prefix = "Rincian nota: ";
  let out = prefix;
  for (let i = 0; i < parts.length; i += 1) {
    const next = (i === 0 ? "" : "; ") + parts[i];
    const rest = parts.length - i;
    if (out.length + next.length > NOTES_MAX - 20) {
      return `${out}; +${rest} item lain`;
    }
    out += next;
  }
  return out;
}
