import type { PaymentMethod } from "@/lib/ai/types";
import type { OrderItemDraft, ValidatedOrderDraft } from "./types";

/**
 * =====================================================================
 * VALIDATOR DRAFT ORDER — murni, tanpa React/Supabase.
 * =====================================================================
 * Dipakai DUA kali (sama seperti validateTransaction):
 * 1. Sesudah parse AI/simulasi — sebelum INSERT ke tabel orders.
 * 2. Saat konfirmasi order — parsed_items dibaca ulang dari DB dan
 *    divalidasi ULANG (data lama tidak dipercaya mentah).
 *
 * Prinsip:
 * - Item: title 1–160, quantity >0 (numeric(12,2)), unit_price ≥0,
 *   notes ≤200 opsional. Maks 50 item per order.
 * - customer_name ≤120, payment_method enum 4 nilai atau null.
 * - total = Σ round2(quantity × unit_price) — dihitung DI SINI,
 *   bukan dipercaya dari input.
 */

export const MAX_ORDER_ITEMS = 50;
const MAX_CUSTOMER_NAME = 120;
const MAX_ITEM_TITLE = 160;
const MAX_ITEM_NOTES = 200;
const MAX_QUANTITY = 999999; // numeric(12,2) → 10 digit bulat

const PAYMENT_METHODS: readonly PaymentMethod[] = [
  "cash",
  "transfer",
  "qris",
  "ewallet",
];

export interface OrderValidationResult {
  valid: boolean;
  errors: string[];
  data: ValidatedOrderDraft | null;
}

function toNumber(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const cleaned = value
      .trim()
      .replace(/[^\d.,-]/g, "")
      .replace(/\./g, "")
      .replace(",", ".");
    const parsed = Number.parseFloat(cleaned);
    if (Number.isFinite(parsed)) return parsed;
  }
  return Number.NaN;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function cleanText(value: unknown, max: number): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

/**
 * Validasi draft order mentah (bentuk OrderParseResponse / jsonb).
 * `raw` boleh berupa objek utuh {customer_name, payment_method, items}
 * atau langsung array items.
 */
export function validateOrderDraft(raw: unknown): OrderValidationResult {
  const errors: string[] = [];
  const input = (raw ?? {}) as Record<string, unknown>;

  const itemsRaw = Array.isArray(raw) ? raw : input.items;
  if (!Array.isArray(itemsRaw) || itemsRaw.length === 0) {
    return {
      valid: false,
      errors: ["Order minimal memiliki 1 item."],
      data: null,
    };
  }
  if (itemsRaw.length > MAX_ORDER_ITEMS) {
    return {
      valid: false,
      errors: [`Order maksimal ${MAX_ORDER_ITEMS} item.`],
      data: null,
    };
  }

  // ---------- customer_name ----------
  const rawName =
    typeof input.customer_name === "string"
      ? input.customer_name.replace(/\s+/g, " ").trim()
      : "";
  if (rawName.length > MAX_CUSTOMER_NAME) {
    errors.push(`Nama customer maksimal ${MAX_CUSTOMER_NAME} karakter.`);
  }
  const customerName = rawName ? rawName.slice(0, MAX_CUSTOMER_NAME) : null;

  // ---------- payment_method ----------
  let payment: PaymentMethod | null = null;
  const rawPayment = input.payment_method;
  if (typeof rawPayment === "string" && rawPayment !== "") {
    if (PAYMENT_METHODS.includes(rawPayment as PaymentMethod)) {
      payment = rawPayment as PaymentMethod;
    } else {
      errors.push("Metode pembayaran tidak dikenal.");
    }
  }

  // ---------- items ----------
  const items: OrderItemDraft[] = [];
  itemsRaw.forEach((entry, index) => {
    const item = (entry ?? {}) as Record<string, unknown>;
    const label = `Item ke-${index + 1}`;

    const title = cleanText(item.title, MAX_ITEM_TITLE + 50); // buffer lalu cek
    if (title.length < 1 || title.length > MAX_ITEM_TITLE) {
      errors.push(`${label}: nama item wajib diisi (maks 160 karakter).`);
      return;
    }

    const quantity = toNumber(item.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > MAX_QUANTITY) {
      errors.push(`${label}: jumlah wajib angka lebih dari 0.`);
      return;
    }

    const unitPrice = toNumber(item.unit_price);
    if (!Number.isFinite(unitPrice) || unitPrice < 0) {
      errors.push(`${label}: harga satuan wajib angka tidak negatif.`);
      return;
    }

    const notes = cleanText(item.notes, MAX_ITEM_NOTES);
    items.push({
      title,
      quantity,
      unit_price: unitPrice,
      ...(notes ? { notes } : {}),
    });
  });

  if (items.length === 0 && errors.length === 0) {
    errors.push("Order minimal memiliki 1 item yang valid.");
  }

  if (errors.length > 0) {
    return { valid: false, errors, data: null };
  }

  const total = round2(
    items.reduce((sum, item) => sum + round2(item.quantity * item.unit_price), 0)
  );

  return {
    valid: true,
    errors: [],
    data: { customer_name: customerName, payment_method: payment, items, total },
  };
}
