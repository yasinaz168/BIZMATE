import { describe, expect, it } from "vitest";
import {
  buildProfit,
  buildReport,
  combineProductRanking,
  enumerateDays,
  parseReportFilters,
  pctChange,
  previousRange,
  rangeToQueryBounds,
  resolveReportRange,
  transactionsToCsv,
  type ReportRange,
  type ReportRow,
} from "./reports";

const range: ReportRange = {
  key: "7d",
  label: "t",
  fromDay: "2026-03-01",
  toDay: "2026-03-03",
};

const row = (over: Partial<ReportRow>): ReportRow => ({
  type: "income",
  title: "Kopi",
  quantity: 1,
  total: 10000,
  transacted_at: "2026-03-02T05:00:00.000Z",
  payment_method: "cash",
  status: "completed",
  ...over,
});

describe("resolveReportRange", () => {
  it("nilai tak dikenal → 30 hari terakhir", () => {
    expect(resolveReportRange("ngawur").key).toBe("30d");
    expect(resolveReportRange(undefined).key).toBe("30d");
  });
  it("7d mencakup 7 hari", () => {
    const r = resolveReportRange("7d");
    expect(enumerateDays(r.fromDay, r.toDay)).toHaveLength(7);
  });
  it("bulan lalu: fromDay tanggal 1 dan toDay hari terakhir", () => {
    const r = resolveReportRange("last-month");
    expect(r.fromDay.endsWith("-01")).toBe(true);
    expect(r.fromDay.slice(0, 7)).toBe(r.toDay.slice(0, 7));
  });
});

describe("rentang kustom & filter", () => {
  it("from/to valid → custom; terbalik ditukar; masa depan dipotong ke hari ini", () => {
    const r = resolveReportRange(undefined, "2026-03-10", "2026-03-01");
    expect(r).toMatchObject({ key: "custom", fromDay: "2026-03-01", toDay: "2026-03-10" });
    const f = resolveReportRange(undefined, "2026-01-01", "2999-01-01");
    expect(f.key).toBe("custom");
    expect(f.toDay <= new Date().toISOString().slice(0, 10) + "T").toBe(true);
  });
  it("tanggal ngawur → kembali ke preset", () => {
    expect(resolveReportRange("7d", "abc", "2026-03-01").key).toBe("7d");
  });
  it("parseReportFilters hanya menerima nilai yang dikenal", () => {
    expect(parseReportFilters({ payment: "qris", source: "pos" })).toEqual({ payment: "qris", source: "pos" });
    expect(parseReportFilters({ payment: "bitcoin", source: ["x"] })).toEqual({ payment: null, source: null });
  });
});

describe("rangeToQueryBounds", () => {
  it("batas atas = awal hari setelah toDay (WIB)", () => {
    const b = rangeToQueryBounds(range);
    expect(b.gte).toBe("2026-02-28T17:00:00.000Z");
    expect(b.lt).toBe("2026-03-03T17:00:00.000Z");
  });
});

describe("buildReport", () => {
  it("menjumlahkan pemasukan/pengeluaran & mengabaikan draft/void", () => {
    const r = buildReport(
      [
        row({ total: 10000 }),
        row({ total: 5000, type: "expense", title: "Gula" }),
        row({ total: 99999, status: "void" }),
        row({ total: 99999, status: "draft" }),
      ],
      range
    );
    expect(r.income).toBe(10000);
    expect(r.expense).toBe(5000);
    expect(r.profit).toBe(5000);
    expect(r.transactionCount).toBe(2);
  });

  it("deret harian mengisi hari kosong dengan 0", () => {
    const r = buildReport([row({})], range);
    expect(r.daily).toHaveLength(3);
    expect(r.daily.filter((d) => d.value === 0)).toHaveLength(2);
  });

  it("produk terlaris diurutkan berdasarkan jumlah", () => {
    const r = buildReport(
      [
        row({ title: "A", quantity: 1 }),
        row({ title: "B", quantity: 5 }),
        row({ title: "B", quantity: 2 }),
      ],
      range
    );
    expect(r.topProducts[0]).toMatchObject({ name: "B", sold: 7, rank: 1 });
  });

  it("rata-rata transaksi 0 bila tanpa pemasukan", () => {
    expect(buildReport([], range).averageIncome).toBe(0);
  });
});

describe("previousRange & pctChange", () => {
  it("periode sebelumnya sama panjang dan tepat sebelum fromDay", () => {
    const prev = previousRange(range); // 1–3 Mar → 26–28 Feb
    expect(prev.toDay).toBe("2026-02-28");
    expect(prev.fromDay).toBe("2026-02-26");
    expect(enumerateDays(prev.fromDay, prev.toDay)).toHaveLength(3);
  });
  it("pctChange: null bila pembanding 0, bulat bila ada", () => {
    expect(pctChange(100, 0)).toBeNull();
    expect(pctChange(150, 100)).toBe(50);
    expect(pctChange(50, 100)).toBe(-50);
  });
});

describe("buildProfit", () => {
  it("laba kotor = pendapatan − modal − diskon; cakupan modal dihitung", () => {
    const p = buildProfit(
      [
        { transaction_id: "t1", product_name: "A", quantity: 2, total: 20000, unit_cost: 4000 },
        { transaction_id: "t1", product_name: "B", quantity: 1, total: 10000, unit_cost: null },
      ],
      new Map([["t1", 1000]])
    );
    // item A: 20000 − 8000 = 12000; diskon 1000 → 11000
    expect(p.grossProfit).toBe(11000);
    expect(p.coveragePct).toBe(67); // 20000 / 30000
    expect(p.products.find((x) => x.name === "B")?.profit).toBeNull();
    expect(p.products.find((x) => x.name === "A")?.profit).toBe(12000);
  });
  it("tanpa modal sama sekali → grossProfit null", () => {
    const p = buildProfit([
      { transaction_id: "t", product_name: "A", quantity: 1, total: 5000, unit_cost: null },
    ]);
    expect(p.grossProfit).toBeNull();
    expect(p.marginPct).toBeNull();
  });
});

describe("combineProductRanking", () => {
  it("menambahkan pemasukan non-POS per judul, melewati transaksi yang sudah punya item", () => {
    const merged = combineProductRanking(
      [{ name: "Kopi", sold: 2, revenue: 20000, profit: 10000 }],
      [
        row({ id: "pos1", title: "Penjualan Kasir: Kopi", total: 20000 }),
        row({ id: "m1", title: "Jasa servis", total: 50000, quantity: 1 }),
      ],
      new Set(["pos1"])
    );
    expect(merged.map((m) => m.name)).toEqual(["Jasa servis", "Kopi"]);
  });
});

describe("buildReport — pola waktu & sumber", () => {
  it("menghitung per jam/hari (WIB), sumber, dan pengeluaran terbesar", () => {
    // 2026-03-02 05:00Z = 12:00 WIB, hari Senin
    const r = buildReport(
      [
        row({ source: "pos", discount: 500 }),
        row({ type: "expense", title: "Sewa", total: 40000 }),
      ],
      range
    );
    expect(r.peakHour).toBe("12.00");
    expect(r.bestWeekday).toBe("Sen");
    expect(r.sourceBreakdown[0].source).toBe("pos");
    expect(r.topExpenses[0]).toMatchObject({ title: "Sewa", total: 40000 });
    expect(r.discountTotal).toBe(500);
  });
});

describe("transactionsToCsv", () => {
  it("meng-escape pemisah/kutip dan menetralkan formula", () => {
    const csv = transactionsToCsv([row({ title: '=HYPERLINK("x");a' })]);
    const dataLine = csv.split("\r\n")[1];
    expect(dataLine).toContain("\"'=HYPERLINK(\"\"x\"\");a\"");
  });
  it("memakai pemisah ; dan label metode Indonesia (Excel id-ID)", () => {
    const csv = transactionsToCsv([row({ title: "Teh, manis", payment_method: "cash" })]);
    const cells = csv.split("\r\n")[1].split(";");
    expect(cells).toHaveLength(6);
    expect(cells[2]).toBe("Teh, manis");
    expect(cells[4]).toBe("Tunai");
  });
  it("header selalu ada", () => {
    expect(transactionsToCsv([]).startsWith("Tanggal;Jenis")).toBe(true);
  });
});
