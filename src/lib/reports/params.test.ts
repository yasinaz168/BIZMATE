import { describe, expect, it } from "vitest";
import {
  parseReportParams,
  reportRangeLabel,
  resolveReportRange,
  REPORT_PRESETS,
} from "./params";

const TODAY = "2026-11-28"; // Sabtu, November 2026

describe("parseReportParams", () => {
  it("preset tidak dikenal → fallback this_month", () => {
    expect(parseReportParams({}).preset).toBe("this_month");
    expect(parseReportParams({ preset: "tahun" }).preset).toBe("this_month");
    expect(parseReportParams({ preset: ["7d", "30d"] }).preset).toBe("7d");
  });

  it("semua preset dikenal diterima", () => {
    for (const p of REPORT_PRESETS) {
      expect(parseReportParams({ preset: p }).preset).toBe(p);
    }
  });

  it("from/to hanya valid bila tanggal kalender nyata", () => {
    const ok = parseReportParams({ from: "2026-01-05", to: "2026-01-07" });
    expect(ok.fromDay).toBe("2026-01-05");
    expect(ok.toDay).toBe("2026-01-07");

    const bad = parseReportParams({ from: "2026-13-45", to: "bukan" });
    expect(bad.fromDay).toBeNull();
    expect(bad.toDay).toBeNull();
  });
});

describe("resolveReportRange", () => {
  it("today → satu hari", () => {
    const r = resolveReportRange({ preset: "today", fromDay: null, toDay: null }, TODAY);
    expect(r).toEqual({ fromDay: TODAY, toDay: TODAY, preset: "today" });
  });

  it("7d / 30d → mundur inklusif dari hari ini", () => {
    expect(resolveReportRange({ preset: "7d", fromDay: null, toDay: null }, TODAY)).toMatchObject({
      fromDay: "2026-11-22",
      toDay: TODAY,
    });
    expect(resolveReportRange({ preset: "30d", fromDay: null, toDay: null }, TODAY)).toMatchObject({
      fromDay: "2026-10-30",
      toDay: TODAY,
    });
  });

  it("this_month → tanggal 1 s/d hari ini", () => {
    const r = resolveReportRange({ preset: "this_month", fromDay: null, toDay: null }, TODAY);
    expect(r).toEqual({ fromDay: "2026-11-01", toDay: TODAY, preset: "this_month" });
  });

  it("last_month → seluruh bulan sebelumnya", () => {
    const r = resolveReportRange({ preset: "last_month", fromDay: null, toDay: null }, TODAY);
    expect(r).toEqual({ fromDay: "2026-10-01", toDay: "2026-10-31", preset: "last_month" });
  });

  it("last_month di Januari → bulan Desember tahun lalu", () => {
    const r = resolveReportRange({ preset: "last_month", fromDay: null, toDay: null }, "2026-01-15");
    expect(r).toEqual({ fromDay: "2025-12-01", toDay: "2025-12-31", preset: "last_month" });
  });

  it("custom memakai from/to; terbalik ditukar", () => {
    const r = resolveReportRange(
      { preset: "custom", fromDay: "2026-03-10", toDay: "2026-03-01" },
      TODAY
    );
    expect(r.fromDay).toBe("2026-03-01");
    expect(r.toDay).toBe("2026-03-10");
  });

  it("custom tidak lengkap/invalid → fallback this_month", () => {
    const r = resolveReportRange({ preset: "custom", fromDay: "2026-03-01", toDay: null }, TODAY);
    expect(r.fromDay).toBe("2026-11-01");
    expect(r.toDay).toBe(TODAY);
  });

  it("preset non-kustom mengabaikan from/to", () => {
    const r = resolveReportRange(
      { preset: "today", fromDay: "2020-01-01", toDay: "2020-01-31" },
      TODAY
    );
    expect(r.fromDay).toBe(TODAY);
  });
});

describe("reportRangeLabel", () => {
  it("satu hari → satu label; rentang → 'dari – sampai'", () => {
    expect(reportRangeLabel({ fromDay: "2026-11-28", toDay: "2026-11-28", preset: "today" })).toBe(
      "28 Nov 2026"
    );
    const range = reportRangeLabel({ fromDay: "2026-11-01", toDay: "2026-11-28", preset: "this_month" });
    expect(range).toContain("–");
    expect(range).toContain("Nov 2026");
  });
});
