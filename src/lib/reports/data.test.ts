import { describe, expect, it } from "vitest";
import { buildReportCsv, type CsvTransactionRow } from "./data";

function row(over: Partial<CsvTransactionRow>): CsvTransactionRow {
  return {
    transacted_at: "2026-11-27T05:00:00.000Z",
    title: "Penjualan kopi",
    type: "income",
    source: "ai_chat",
    payment_method: "qris",
    quantity: 2,
    unit_price: 15000,
    total: 30000,
    notes: "",
    status: "completed",
    ...over,
  };
}

describe("buildReportCsv", () => {
  it("header, BOM, delimiter ';', dan baris ringkasan", () => {
    const csv = buildReportCsv([row({})], "1 Nov – 28 Nov 2026");
    expect(csv.charCodeAt(0)).toBe(0xfeff); // BOM UTF-8
    const lines = csv.replace(/^﻿/, "").trim().split("\r\n");
    expect(lines[0]).toContain("Laporan BIZMATE");
    expect(lines[1]).toContain("Tanggal;Keterangan;Jenis");
    expect(lines[2]).toContain("Penjualan kopi");
    expect(lines[2]).toContain("Pemasukan");
    expect(lines[2]).toContain("AI Chat");
    expect(lines[2]).toContain("QRIS");
    expect(lines.at(-4)).toContain("Jumlah transaksi: 1");
    expect(lines.at(-3)).toContain("Total pemasukan: 30000");
    expect(lines.at(-1)).toContain("Laba/rugi bersih: 30000");
  });

  it("draft & void tidak masuk CSV; expense mengurangi laba", () => {
    const csv = buildReportCsv(
      [
        row({ id: undefined, total: 100 }),
        row({ type: "expense", total: 40, title: "Beli gula", status: "completed" }),
        row({ type: "income", total: 999, status: "draft" }),
        row({ type: "income", total: 999, status: "void" }),
      ],
      "test"
    );
    expect(csv).not.toContain("999");
    expect(csv).toContain("Total pemasukan: 100");
    expect(csv).toContain("Total pengeluaran: 40");
    expect(csv).toContain("Laba/rugi bersih: 60");
  });

  it("field mengandung ; atau kutip di-escape dengan benar", () => {
    const csv = buildReportCsv(
      [row({ title: 'Kopi; "spesial"\\lain' })],
      "test"
    );
    expect(csv).toContain('"Kopi; ""spesial""\\lain"');
  });
});
