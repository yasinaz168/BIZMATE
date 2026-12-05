import { describe, expect, it } from "vitest";
import { parseTransactionsParams } from "@/lib/transactions/filters";
import { dashboardStatHrefs } from "./stat-links";

function paramsOf(href: string): Record<string, string> {
  const [path, qs] = href.split("?");
  expect(path).toBe("/transaksi");
  return Object.fromEntries(new URLSearchParams(qs));
}

describe("dashboardStatHrefs", () => {
  const hrefs = dashboardStatHrefs("2026-12-05");

  it("penjualan hari ini = pemasukan selesai, hari ini saja", () => {
    expect(paramsOf(hrefs.todaySales)).toEqual({
      from: "2026-12-05",
      to: "2026-12-05",
      type: "income",
      status: "completed",
    });
  });

  it("kartu bulanan = awal bulan s.d. hari ini, status selesai", () => {
    expect(paramsOf(hrefs.monthSales)).toEqual({
      from: "2026-12-01",
      to: "2026-12-05",
      status: "completed",
      type: "income",
    });
    expect(paramsOf(hrefs.monthTransactions)).toEqual({
      from: "2026-12-01",
      to: "2026-12-05",
      status: "completed",
    });
    expect(paramsOf(hrefs.monthExpenses).type).toBe("expense");
  });

  it("semua link lolos parser filter halaman transaksi", () => {
    for (const href of Object.values(hrefs)) {
      const f = parseTransactionsParams(paramsOf(href));
      expect(f.fromDay).not.toBeNull();
      expect(f.toDay).not.toBeNull();
      expect(f.status).toBe("completed");
    }
  });
});
