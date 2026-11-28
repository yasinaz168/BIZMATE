import { describe, expect, it } from "vitest";
import { parseOrderSimulation } from "./order-mock";

/**
 * Unit test Mode Simulasi order customer (rule-based).
 *
 * Prinsip yang dijaga (jangan menebak):
 * - Item tanpa harga TIDAK dibuat — dilaporkan di reply.
 * - Kuantitas + 1 nominal tanpa "per/@/total" = ambigu → dilewati.
 * - "total RpX" → harga satuan = total / qty; multi nominal → ambigu.
 * - customer & metode bayar terdeteksi tapi tak pernah mengarang item.
 */

describe("parseOrderSimulation — item jelas", () => {
  it("pecah multi item per koma/baris", () => {
    const r = parseOrderSimulation("2 es teh @15rb, 1 nasi goreng per 20rb");
    expect(r.items).toHaveLength(2);
    expect(r.items[0]).toMatchObject({ quantity: 2, unit_price: 15000 });
    expect(r.items[1]).toMatchObject({ quantity: 1, unit_price: 20000 });
    expect(r.items[0].title.toLowerCase()).toContain("es teh");
    expect(r.reply).toContain("Draf order");
  });

  it("harga satuan eksplisit 'per'/'@' diterima", () => {
    const r = parseOrderSimulation("3 paket @20rb");
    expect(r.items).toHaveLength(1);
    expect(r.items[0]).toMatchObject({ quantity: 3, unit_price: 20000 });
  });

  it("'total' → nominal dibagi kuantitas", () => {
    const r = parseOrderSimulation("3 paket total 60rb");
    expect(r.items).toHaveLength(1);
    expect(r.items[0]).toMatchObject({ quantity: 3, unit_price: 20000 });
  });

  it("deteksi customer & metode bayar", () => {
    const r = parseOrderSimulation("atas nama Budi: 2 es teh @15rb, bayar qris");
    expect(r.customer_name).toBe("Budi");
    expect(r.payment_method).toBe("qris");
    expect(r.items).toHaveLength(1);
  });
});

describe("parseOrderSimulation — tidak menebak", () => {
  it("pesan tanpa harga → items kosong + klarifikasi", () => {
    const r = parseOrderSimulation("halo, mau tanya harga es teh dong");
    expect(r.items).toEqual([]);
    expect(r.reply.length).toBeGreaterThan(0);
  });

  it("kuantitas + nominal tanpa penanda → ambigu, dilewati", () => {
    const r = parseOrderSimulation("2 es teh 15rb, 1 nasi goreng per 20rb");
    // "2 es teh 15rb" ambigu (2 item: satuan atau total?) → dilewati;
    // "1 nasi goreng per 20rb" qty 1 + 'per' → satuan
    expect(r.items).toHaveLength(1);
    expect(r.items[0].title.toLowerCase()).toContain("nasi goreng");
    expect(r.reply).toContain("Dilewati");
  });

  it("multi nominal tanpa penanda → dilewati", () => {
    const r = parseOrderSimulation("es teh 15rb 20rb");
    expect(r.items).toEqual([]);
  });

  it("pesan terlalu pendek → items kosong", () => {
    const r = parseOrderSimulation("hi");
    expect(r.items).toEqual([]);
  });
});
