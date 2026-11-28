import { describe, expect, it } from "vitest";
import { validateOrderDraft, MAX_ORDER_ITEMS } from "./validate";

/**
 * Unit test validator draft order (AI Order Intelligence).
 *
 * Prinsip yang dijaga:
 * - total SELALU dihitung server (Σ round2(qty × harga)) — input total
 *   tidak pernah dipercaya (draft bahkan tidak punya field total input).
 * - Item rusak / nama customer kepanjangan / metode tak dikenal →
 *   valid=false + pesan Indonesia; tidak pernah melempar exception.
 * - parsed_items dari DB yang sudah korup harus GAGAL validasi saat
 *   konfirmasi (lapisan kedua validasi ulang).
 */

const validDraft = {
  customer_name: "Budi",
  payment_method: "qris",
  items: [
    { title: "Es Teh Manis", quantity: 2, unit_price: 15000 },
    { title: "Nasi Goreng", quantity: 1, unit_price: 20000 },
  ],
};

describe("validateOrderDraft — draft valid", () => {
  it("menerima draft lengkap dan menghitung total server-side", () => {
    const res = validateOrderDraft(validDraft);
    expect(res.valid).toBe(true);
    expect(res.data?.customer_name).toBe("Budi");
    expect(res.data?.payment_method).toBe("qris");
    expect(res.data?.total).toBe(50000); // 2×15000 + 1×20000
  });

  it("menerima draft minimal (customer & pembayaran null)", () => {
    const res = validateOrderDraft({
      items: [{ title: "Kerupuk", quantity: 3, unit_price: 5000 }],
    });
    expect(res.valid).toBe(true);
    expect(res.data?.customer_name).toBeNull();
    expect(res.data?.payment_method).toBeNull();
    expect(res.data?.total).toBe(15000);
  });

  it("menerima array items langsung (parsed_items jsonb)", () => {
    const res = validateOrderDraft([{ title: "A", quantity: 1, unit_price: 1000 }]);
    expect(res.valid).toBe(true);
    expect(res.data?.total).toBe(1000);
  });

  it("total memakai round2 per item (desimal aman)", () => {
    const res = validateOrderDraft({
      items: [{ title: "Jasa", quantity: 1.5, unit_price: 3333.33 }],
    });
    expect(res.valid).toBe(true);
    expect(res.data?.total).toBe(Math.round(1.5 * 3333.33 * 100) / 100);
  });

  it("string angka Indonesia dinormalisasi", () => {
    const res = validateOrderDraft({
      items: [{ title: "A", quantity: "2", unit_price: "15.000" }],
    });
    expect(res.valid).toBe(true);
    expect(res.data?.total).toBe(30000);
  });
});

describe("validateOrderDraft — draft tidak valid", () => {
  it("items kosong / bukan array → invalid", () => {
    expect(validateOrderDraft({ items: [] }).valid).toBe(false);
    expect(validateOrderDraft({ items: "bukan array" }).valid).toBe(false);
    expect(validateOrderDraft(null).valid).toBe(false);
  });

  it("melebihi batas item → invalid", () => {
    const items = Array.from({ length: MAX_ORDER_ITEMS + 1 }, (_, i) => ({
      title: `Item ${i}`,
      quantity: 1,
      unit_price: 1000,
    }));
    expect(validateOrderDraft({ items }).valid).toBe(false);
  });

  it("judul kosong / terlalu panjang → invalid", () => {
    expect(
      validateOrderDraft({ items: [{ title: "  ", quantity: 1, unit_price: 1 }] }).valid
    ).toBe(false);
    expect(
      validateOrderDraft({
        items: [{ title: "x".repeat(161), quantity: 1, unit_price: 1 }],
      }).valid
    ).toBe(false);
  });

  it("quantity nol/negatif/non-angka → invalid", () => {
    for (const quantity of [0, -1, "abc"]) {
      const res = validateOrderDraft({
        items: [{ title: "A", quantity, unit_price: 100 }],
      });
      expect(res.valid).toBe(false);
      expect(res.errors.join(" ")).toContain("jumlah");
    }
  });

  it("unit_price negatif → invalid; nol diterima (item gratis)", () => {
    expect(
      validateOrderDraft({ items: [{ title: "A", quantity: 1, unit_price: -5 }] }).valid
    ).toBe(false);
    const free = validateOrderDraft({ items: [{ title: "A", quantity: 1, unit_price: 0 }] });
    expect(free.valid).toBe(true);
    expect(free.data?.total).toBe(0);
  });

  it("payment_method tak dikenal → invalid", () => {
    const res = validateOrderDraft({ ...validDraft, payment_method: "bitcoin" });
    expect(res.valid).toBe(false);
    expect(res.errors.join(" ")).toContain("Metode pembayaran");
  });

  it("customer_name terlalu panjang → invalid (bukan dipotong diam-diam)", () => {
    const res = validateOrderDraft({
      ...validDraft,
      customer_name: "x".repeat(121),
    });
    expect(res.valid).toBe(false);
  });

  it("satu item rusak menggagalkan seluruh draft (tidak setengah jadi)", () => {
    const res = validateOrderDraft({
      items: [
        { title: "Es Teh", quantity: 2, unit_price: 15000 },
        { title: "", quantity: 1, unit_price: 5000 },
      ],
    });
    expect(res.valid).toBe(false);
    expect(res.data).toBeNull();
  });
});
