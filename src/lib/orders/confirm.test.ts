import { describe, expect, it } from "vitest";
import {
  buildOrderTransactionPayload,
  buildOrderTransactionNotes,
  buildOrderTransactionTitle,
} from "./confirm";
import type { ValidatedOrderDraft } from "./types";

/**
 * Unit test pembangun transaksi dari order (konfirmasi → transaksi).
 *
 * Prinsip yang dijaga:
 * - source WAJIB 'ai_order' (label & filter transaksi bergantung padanya).
 * - total/orderId ditulis apa adanya dari draft yang sudah divalidasi —
 *   payload TIDAK mempercayai input klien.
 * - request_id = id order → kunci idempotency konversi.
 */

const draft: ValidatedOrderDraft = {
  customer_name: "Budi",
  payment_method: "qris",
  items: [
    { title: "Es Teh Manis", quantity: 2, unit_price: 15000 },
    { title: "Nasi Goreng", quantity: 1, unit_price: 20000 },
  ],
  total: 50000,
};

describe("buildOrderTransactionPayload", () => {
  it("menghasilkan transaksi income source ai_order dengan total draft", () => {
    const p = buildOrderTransactionPayload(draft, "biz-1", "order-9") as Record<
      string,
      unknown
    >;
    expect(p.type).toBe("income");
    expect(p.source).toBe("ai_order");
    expect(p.status).toBe("completed");
    expect(p.business_id).toBe("biz-1");
    expect(p.total).toBe(50000);
    expect(p.unit_price).toBe(50000);
    expect(p.quantity).toBe(1);
    expect(p.payment_method).toBe("qris");
    expect(p.request_id).toBe("order-9");
  });

  it("payment_method null → fallback 'cash' (kolom NOT NULL)", () => {
    const p = buildOrderTransactionPayload(
      { ...draft, payment_method: null },
      "b",
      "o"
    ) as Record<string, unknown>;
    expect(p.payment_method).toBe("cash");
  });

  it("transacted_at = siang hari WIB hari ini (bukan jam server)", () => {
    const p = buildOrderTransactionPayload(draft, "b", "o") as Record<
      string,
      unknown
    >;
    const iso = String(p.transacted_at);
    expect(iso).toMatch(/T05:00:00\.000Z$/); // 12:00 WIB = 05:00 UTC
  });

  it("notes memuat rincian item & nama customer, dibatasi 500 karakter", () => {
    const notes = buildOrderTransactionNotes(draft);
    expect(notes).toContain("2× Es Teh Manis");
    expect(notes).toContain("Customer: Budi");
    expect(notes.length).toBeLessThanOrEqual(500);
  });

  it("judul pakai nama customer bila ada, fallback nama item pertama", () => {
    expect(buildOrderTransactionTitle(draft)).toBe("Pesanan Budi");
    expect(
      buildOrderTransactionTitle({ ...draft, customer_name: null })
    ).toContain("Es Teh Manis");
    // +1 item suffix saat multi item
    expect(
      buildOrderTransactionTitle({ ...draft, customer_name: null })
    ).toContain("+1 item");
  });
});
