import { describe, expect, it } from "vitest";
import { amountsInText, toNumber, validateReceiptStructure } from "./validate-structure";

/**
 * Validasi struktur nota dari model vision — anti angka karangan.
 * Status "read" HANYA untuk nilai yang berpijak pada transkripsi.
 */

const TODAY = "2026-12-03";

const RAW = `TOKO SUMBER REJEKI
Jl. Pendidikan Sangatta
02/12/2026 10:15
Gula Pasir 1kg   2 x 15.000   30.000
Minyak Goreng 1L          18.000
TOTAL                     48.000
TUNAI                     50.000
KEMBALI                    2.000`;

const GOOD = {
  is_receipt: true,
  raw_text: RAW,
  shop_name: "Toko Sumber Rejeki",
  date: "2026-12-02",
  items: [
    { name: "Gula Pasir 1kg", quantity: 2, unit_price: 15000, total: 30000 },
    { name: "Minyak Goreng 1L", quantity: 1, unit_price: 18000, total: 18000 },
  ],
  total: 48000,
};

describe("amountsInText / toNumber", () => {
  it("membaca format Rupiah Indonesia", () => {
    const a = amountsInText("Rp1.250.000,00 dan 25.000 serta 12,5");
    expect(a.has(1250000)).toBe(true);
    expect(a.has(25000)).toBe(true);
    expect(a.has(12.5)).toBe(true);
  });

  it("toNumber menerima number & string Rupiah, menolak selain itu", () => {
    expect(toNumber(15000)).toBe(15000);
    expect(toNumber("Rp 25.000")).toBe(25000);
    expect(toNumber("1,5")).toBe(1.5);
    expect(toNumber("lima ribu")).toBeNull();
    expect(toNumber(null)).toBeNull();
    expect(toNumber(Number.NaN)).toBeNull();
  });
});

describe("validateReceiptStructure — nota jelas", () => {
  it("nilai yang ada di transkripsi → read", () => {
    const { draft, warnings, notReceipt } = validateReceiptStructure(GOOD, RAW, TODAY);
    expect(notReceipt).toBe(false);
    expect(draft.shop_name).toEqual({ value: "Toko Sumber Rejeki", status: "read" });
    expect(draft.transacted_at).toEqual({ value: "2026-12-02", status: "read" });
    expect(draft.total).toEqual({ value: 48000, status: "read" });
    expect(draft.items).toHaveLength(2);
    expect(draft.items[0].unit_price.status).toBe("read");
    expect(draft.items[1].quantity).toEqual({ value: 1, status: "read" });
    expect(warnings.join(" ")).not.toContain("perlu dicek");
  });
});

describe("validateReceiptStructure — anti karangan", () => {
  it("total yang TIDAK ada di teks nota → needs_review, bukan read", () => {
    const { draft, warnings } = validateReceiptStructure({ ...GOOD, total: 99000, items: [] }, RAW, TODAY);
    expect(draft.total).toEqual({ value: 99000, status: "needs_review" });
    expect(warnings.join(" ")).toContain("perlu dicek");
  });

  it("nama toko yang tidak tercetak → needs_review", () => {
    const { draft } = validateReceiptStructure({ ...GOOD, shop_name: "Indomaret" }, RAW, TODAY);
    expect(draft.shop_name.status).toBe("needs_review");
  });

  it("qty × harga ≠ subtotal → harga & subtotal diturunkan ke needs_review", () => {
    const bad = {
      ...GOOD,
      items: [{ name: "Gula Pasir 1kg", quantity: 3, unit_price: 15000, total: 30000 }],
      total: 30000,
    };
    const { draft } = validateReceiptStructure(bad, RAW, TODAY);
    expect(draft.items[0].unit_price.status).toBe("needs_review");
    expect(draft.items[0].total.status).toBe("needs_review");
  });

  it("jumlah item ≠ total → total needs_review + peringatan pajak/diskon", () => {
    const bad = { ...GOOD, items: [GOOD.items[0]] }; // 30.000 vs total 48.000
    const { draft, warnings } = validateReceiptStructure(bad, RAW, TODAY);
    expect(draft.total.status).toBe("needs_review");
    expect(warnings.join(" ")).toContain("berbeda dengan total");
  });

  it("nilai kosong/negatif/tidak valid → unread (null), tidak ditebak", () => {
    const { draft, warnings } = validateReceiptStructure(
      { ...GOOD, total: null, shop_name: "  ", date: "2026-02-30", items: [{ name: "X", quantity: -1, unit_price: "abc", total: 0 }] },
      RAW,
      TODAY
    );
    expect(draft.total).toEqual({ value: null, status: "unread" });
    expect(draft.shop_name).toEqual({ value: null, status: "unread" });
    expect(draft.transacted_at).toEqual({ value: null, status: "unread" });
    expect(draft.items[0].quantity.status).toBe("unread");
    expect(draft.items[0].unit_price.status).toBe("unread");
    expect(warnings.join(" ")).toContain("Total nota tidak terbaca");
  });

  it("tanggal masa depan → needs_review + peringatan", () => {
    const { draft, warnings } = validateReceiptStructure({ ...GOOD, date: "2027-01-01" }, RAW, TODAY);
    expect(draft.transacted_at.status).toBe("needs_review");
    expect(warnings.join(" ")).toContain("masa depan");
  });

  it("bukan nota → notReceipt + draft kosong", () => {
    const { draft, notReceipt, warnings } = validateReceiptStructure({ is_receipt: false }, "", TODAY);
    expect(notReceipt).toBe(true);
    expect(draft.total.value).toBeNull();
    expect(draft.items).toHaveLength(0);
    expect(warnings[0]).toContain("bukan nota");
  });

  it("input bukan objek → draft kosong + peringatan", () => {
    for (const bad of [null, "teks", [1, 2], 42]) {
      const { draft, warnings } = validateReceiptStructure(bad, RAW, TODAY);
      expect(draft.total.status).toBe("unread");
      expect(warnings[0]).toContain("tidak valid");
    }
  });

  it("item dibatasi 50", () => {
    const many = Array.from({ length: 60 }, () => ({ name: "Gula Pasir 1kg", quantity: 2, unit_price: 15000, total: 30000 }));
    const { draft, warnings } = validateReceiptStructure({ ...GOOD, items: many }, RAW, TODAY);
    expect(draft.items).toHaveLength(50);
    expect(warnings.join(" ")).toContain("50 item pertama");
  });
});
