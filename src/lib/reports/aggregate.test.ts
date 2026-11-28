import { describe, expect, it } from "vitest";
import { aggregateReport, enumerateDays, enumerateMonths, type ReportRow } from "./aggregate";
import type { ReportRange } from "./params";

const RANGE_3D: ReportRange = { fromDay: "2026-11-26", toDay: "2026-11-28", preset: "custom" };

function tx(over: Partial<ReportRow>): ReportRow {
  return {
    id: "t-1",
    title: "Penjualan kopi",
    type: "income",
    quantity: 1,
    unit_price: 10000,
    total: 10000,
    transacted_at: "2026-11-27T05:00:00.000Z", // 12:00 WIB 27 Nov
    payment_method: "cash",
    source: "manual",
    status: "completed",
    ...over,
  };
}

describe("enumerate helpers", () => {
  it("enumerateDays inklusif & urut", () => {
    expect(enumerateDays("2026-11-26", "2026-11-28")).toEqual([
      "2026-11-26",
      "2026-11-27",
      "2026-11-28",
    ]);
    expect(enumerateDays("2026-11-28", "2026-11-26")).toEqual([]);
  });

  it("enumerateMonths lintas tahun", () => {
    expect(enumerateMonths("2026-11-15", "2027-02-01")).toEqual([
      "2026-11",
      "2026-12",
      "2027-01",
      "2027-02",
    ]);
  });
});

describe("aggregateReport — ringkasan", () => {
  it("income/expense/net/count benar; draft & void tidak dihitung (R1)", () => {
    const rows: ReportRow[] = [
      tx({ id: "a", type: "income", total: 10000 }),
      tx({ id: "b", type: "income", total: 25000, quantity: 2 }),
      tx({ id: "c", type: "expense", total: 8000, title: "Beli gula" }),
      tx({ id: "d", type: "income", total: 99999, status: "draft" }),
      tx({ id: "e", type: "expense", total: 99999, status: "void" }),
    ];
    const r = aggregateReport(rows, RANGE_3D);
    expect(r.summary.income).toBe(35000);
    expect(r.summary.expense).toBe(8000);
    expect(r.summary.net).toBe(27000);
    expect(r.summary.transactionCount).toBe(3);
    expect(r.summary.incomeCount).toBe(2);
    expect(r.summary.expenseCount).toBe(1);
  });

  it("baris tanpa status (data lama) tetap dihitung", () => {
    const r = aggregateReport([tx({ status: undefined, total: 5000 })], RANGE_3D);
    expect(r.summary.income).toBe(5000);
  });
});

describe("aggregateReport — bucket", () => {
  it("rentang ≤62 hari → bucket harian dengan hari kosong terisi nol", () => {
    const rows = [
      tx({ id: "a", transacted_at: "2026-11-26T03:00:00.000Z", total: 100 }), // 26 Nov WIB
      tx({ id: "b", transacted_at: "2026-11-28T10:00:00.000Z", total: 300, type: "expense" }),
    ];
    const r = aggregateReport(rows, RANGE_3D);
    expect(r.daily).toBe(true);
    expect(r.buckets.map((b) => b.key)).toEqual([
      "2026-11-26",
      "2026-11-27",
      "2026-11-28",
    ]);
    expect(r.buckets[0]).toMatchObject({ income: 100, expense: 0 });
    expect(r.buckets[1]).toMatchObject({ income: 0, expense: 0 });
    expect(r.buckets[2]).toMatchObject({ income: 0, expense: 300 });
  });

  it("rentang panjang → bucket bulanan", () => {
    const range: ReportRange = { fromDay: "2026-01-01", toDay: "2026-12-31", preset: "custom" };
    const rows = [tx({ transacted_at: "2026-03-10T05:00:00.000Z", total: 7000 })];
    const r = aggregateReport(rows, range);
    expect(r.daily).toBe(false);
    expect(r.buckets).toHaveLength(12);
    const mar = r.buckets.find((b) => b.key === "2026-03");
    expect(mar?.income).toBe(7000);
    expect(mar?.label).toContain("Mar");
    expect(mar?.label).toContain("2026");
  });

  it("transaksi di luar hari kalender WIB masuk bucket yang benar", () => {
    // 2026-11-28T17:30:00Z = 29 Nov 00:30 WIB → hari 29, di luar rentang 26-28
    const rows = [tx({ transacted_at: "2026-11-28T17:30:00.000Z", total: 100 })];
    const r = aggregateReport(rows, RANGE_3D);
    expect(r.summary.income).toBe(100); // tetap dihitung di ringkasan
    expect(r.buckets.every((b) => b.income === 0)).toBe(true); // tapi tak masuk bucket
  });
});

describe("aggregateReport — produk, metode, daftar", () => {
  it("top products hanya dari pemasukan, urut kuantitas lalu revenue", () => {
    const rows: ReportRow[] = [
      tx({ id: "a", title: "Es Teh", quantity: 5, total: 25000 }),
      tx({ id: "b", title: "Nasi Goreng", quantity: 3, total: 60000 }),
      tx({ id: "c", title: "Es Teh", quantity: 2, total: 10000 }),
      tx({ id: "d", title: "SOP", type: "expense", quantity: 99, total: 50000 }),
    ];
    const r = aggregateReport(rows, RANGE_3D);
    expect(r.topProducts).toHaveLength(2);
    expect(r.topProducts[0]).toMatchObject({ name: "Es Teh", quantity: 7, revenue: 35000 });
    expect(r.topProducts[1]).toMatchObject({ name: "Nasi Goreng", quantity: 3 });
  });

  it("paymentBreakdown menjumlah pemasukan per metode, urut terbesar", () => {
    const rows: ReportRow[] = [
      tx({ id: "a", payment_method: "qris", total: 10000 }),
      tx({ id: "b", payment_method: "cash", total: 40000 }),
      tx({ id: "c", payment_method: "qris", type: "expense", total: 999 }), // expense tidak masuk
    ];
    const r = aggregateReport(rows, RANGE_3D);
    expect(r.paymentBreakdown[0]).toEqual({ method: "cash", total: 40000 });
    expect(r.paymentBreakdown[1]).toEqual({ method: "qris", total: 10000 });
  });

  it("transactions diurut terbaru & dibatasi maxListItems", () => {
    const rows = Array.from({ length: 20 }, (_, i) =>
      tx({
        id: `t${String(i).padStart(2, "0")}`,
        transacted_at: `2026-11-27T${String(i).padStart(2, "0")}:30:00.000Z`,
        total: i,
      })
    );
    const r = aggregateReport(rows, RANGE_3D, { maxListItems: 5 });
    expect(r.transactions).toHaveLength(5);
    // urutan terbaru dulu → id terbesar di depan
    expect(r.transactions[0].id).toBe("t19");
    expect(r.transactions[4].id).toBe("t15");
  });

  it("truncated diteruskan apa adanya", () => {
    const r = aggregateReport([], RANGE_3D, { truncated: true });
    expect(r.truncated).toBe(true);
    expect(r.summary.transactionCount).toBe(0);
  });
});
