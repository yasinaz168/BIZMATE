import { describe, expect, it } from "vitest";
import { toOrderView } from "./view";

/**
 * Unit test pemetaan baris orders → OrderView.
 *
 * Prinsip yang dijaga:
 * - parsed_items DIBACA ULANG lewat validateOrderDraft — item korup
 *   membuat draftValid=false (UI memperingatkan, tidak merender aneh).
 * - total diambil dari kolom DB, BUKAN dihitung ulang dari parsed_items.
 * - status tak dikenal → 'pending' (aman: masih bisa dikonfirmasi ulang).
 */

const validItems = [
  { title: "Es Teh", quantity: 2, unit_price: 15000 },
];

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: "ord-1",
    customer_name: "Budi",
    raw_message: "2 es teh 15rb",
    parsed_items: validItems,
    total: 30000,
    payment_method: "qris",
    status: "pending",
    transaction_id: null,
    created_at: "2026-03-10T05:00:00.000Z",
    ...overrides,
  };
}

describe("toOrderView", () => {
  it("memetakan baris valid → draftValid true, total dari DB", () => {
    const v = toOrderView(row());
    expect(v.draftValid).toBe(true);
    expect(v.items).toHaveLength(1);
    expect(v.items[0]).toMatchObject({ title: "Es Teh", quantity: 2, unit_price: 15000 });
    expect(v.total).toBe(30000);
    expect(v.customerName).toBe("Budi");
    expect(v.paymentLabel).toBe("QRIS");
    expect(v.status).toBe("pending");
    expect(v.transactionId).toBeNull();
  });

  it("parsed_items korup → draftValid false + items kosong", () => {
    const v = toOrderView(row({ parsed_items: [{ title: "", quantity: -1 }] }));
    expect(v.draftValid).toBe(false);
    expect(v.items).toEqual([]);
    // total kolom DB tetap utuh — sumber kebenaran nominal
    expect(v.total).toBe(30000);
  });

  it("parsed_items bukan array → draftValid false", () => {
    const v = toOrderView(row({ parsed_items: "bukan json" }));
    expect(v.draftValid).toBe(false);
  });

  it("status confirmed + transaction_id terbawa", () => {
    const v = toOrderView(
      row({ status: "confirmed", transaction_id: "txn-7" })
    );
    expect(v.status).toBe("confirmed");
    expect(v.transactionId).toBe("txn-7");
  });

  it("status tak dikenal → pending (fail-safe)", () => {
    const v = toOrderView(row({ status: "weird" }));
    expect(v.status).toBe("pending");
  });

  it("createdLabel memakai tanggal Jakarta", () => {
    const v = toOrderView(row({ created_at: "2026-03-10T17:30:00.000Z" })); // 11 Mar 00:30 WIB
    expect(v.createdLabel).toContain("11");
    expect(v.createdLabel).toContain("Mar");
  });
});
