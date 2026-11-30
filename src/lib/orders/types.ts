import type { PaymentMethod } from "@/lib/ai/types";

/**
 * =====================================================================
 * TIPE ORDER — AI Order Intelligence (pesan customer → order → transaksi)
 * =====================================================================
 * Kontrak inti (sama dengan AI chat): parser AI/simulasi hanya menghasilkan
 * INTENT draft. Order disimpan status 'pending'; transaksi hanya dibuat
 * setelah pengguna menekan Konfirmasi (server action memvalidasi ulang).
 */

/** Satu item dalam draft order (sebelum disimpan ke orders.parsed_items). */
export interface OrderItemDraft {
  title: string;
  quantity: number;
  unit_price: number;
  notes?: string;
}

/** Draft order yang sudah divalidasi server (validateOrderDraft). */
export interface ValidatedOrderDraft {
  customer_name: string | null;
  payment_method: PaymentMethod | null;
  items: OrderItemDraft[];
  /** total = Σ round2(quantity × unit_price) — SELALU dihitung server */
  total: number;
}

/** Bentuk JSON yang diminta dari LLM / dihasilkan simulator. */
export interface OrderParseResponse {
  reply: string;
  customer_name: string | null;
  payment_method: PaymentMethod | null;
  /** kosong = bukan order (hanya balasan/klarifikasi) */
  items: Array<{
    title: string;
    quantity: number;
    unit_price: number;
    notes?: string;
  }>;
}

/** Hasil runOrderParser — paralel dengan LlmResult di llm.ts. */
export interface OrderLlmResult {
  parsed: OrderParseResponse;
  simulationMode: boolean;
  status: "connected" | "simulation" | "provider_error";
  reason?: import("@/lib/ai/types").AiStatusReason;
}

/** Baris order seperti dibaca dari tabel `orders` (untuk UI & aksi). */
export interface OrderRow {
  id: string;
  business_id: string;
  customer_name: string | null;
  raw_message: string;
  parsed_items: unknown;
  total: number;
  payment_method: string | null;
  status: "pending" | "confirmed" | "cancelled";
  transaction_id: string | null;
  request_id: string | null;
  created_at: string;
  updated_at: string;
}
