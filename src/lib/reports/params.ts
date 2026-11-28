import { jakartaTodayISO } from "@/lib/time";
import { isValidISODay } from "@/lib/transactions/filters";

/**
 * =====================================================================
 * PARAMETER & RENTANG TANGGAL LAPORAN — murni, tanpa query/DB.
 * =====================================================================
 * - Preset cepat (hari ini, 7 hari, dst.) dihitung di SERVER dari kalender
 *   Asia/Jakarta — bukan dari jam browser.
 * - Preset "custom" memakai parameter `from`/`to` (YYYY-MM-DD kalender
 *   Jakarta); tidak valid/terbalik → fallback aman ke "this_month".
 * - Semua nilai dari URL dinormalisasi di sini; yang tidak dikenal dibuang.
 */

export type ReportPreset =
  | "today"
  | "7d"
  | "30d"
  | "this_month"
  | "last_month"
  | "custom";

export const REPORT_PRESETS: readonly ReportPreset[] = [
  "today",
  "7d",
  "30d",
  "this_month",
  "last_month",
  "custom",
];

export const REPORT_PRESET_LABELS: Record<ReportPreset, string> = {
  today: "Hari ini",
  "7d": "7 hari terakhir",
  "30d": "30 hari terakhir",
  this_month: "Bulan ini",
  last_month: "Bulan lalu",
  custom: "Kustom (pilih tanggal)",
};

export interface ReportParams {
  preset: ReportPreset;
  /** hanya relevan untuk preset "custom" — "yyyy-MM-dd" atau null */
  fromDay: string | null;
  toDay: string | null;
}

/** Rentang efektif dalam hari kalender Jakarta (inklusif). */
export interface ReportRange {
  fromDay: string;
  toDay: string;
  preset: ReportPreset;
}

type ParamBag = Record<string, string | string[] | undefined>;

function firstParam(sp: ParamBag, key: string): string {
  const v = sp[key];
  const s = typeof v === "string" ? v : Array.isArray(v) ? v[0] : undefined;
  return typeof s === "string" ? s : "";
}

/** Parse parameter URL → preset + tanggal kustom (belum di-resolve). */
export function parseReportParams(sp: ParamBag): ReportParams {
  const rawPreset = firstParam(sp, "preset");
  const preset = (REPORT_PRESETS as readonly string[]).includes(rawPreset)
    ? (rawPreset as ReportPreset)
    : "this_month";

  const fromCandidate = firstParam(sp, "from");
  const toCandidate = firstParam(sp, "to");
  const fromValid = isValidISODay(fromCandidate) ? fromCandidate : null;
  const toValid = isValidISODay(toCandidate) ? toCandidate : null;

  return { preset, fromDay: fromValid, toDay: toValid };
}

/** "yyyy-MM-dd" N hari sebelum `todayISO` (kalender Jakarta). */
function daysAgoISO(todayISO: string, days: number): string {
  const base = new Date(`${todayISO}T00:00:00+07:00`);
  const target = new Date(base.getTime() - days * 24 * 60 * 60 * 1000);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(target);
}

/** Rentang preset non-kustom untuk hari `todayISO` ("yyyy-MM-dd"). */
function presetRange(
  preset: Exclude<ReportPreset, "custom">,
  todayISO: string
): { fromDay: string; toDay: string } {
  switch (preset) {
    case "today":
      return { fromDay: todayISO, toDay: todayISO };
    case "7d":
      return { fromDay: daysAgoISO(todayISO, 6), toDay: todayISO };
    case "30d":
      return { fromDay: daysAgoISO(todayISO, 29), toDay: todayISO };
    case "this_month": {
      return { fromDay: `${todayISO.slice(0, 7)}-01`, toDay: todayISO };
    }
    case "last_month": {
      const year = Number(todayISO.slice(0, 4));
      const month = Number(todayISO.slice(5, 7));
      // tanggal 0 bulan berjalan = hari terakhir bulan sebelumnya (WIB)
      const lastDayPrev = new Date(
        Date.UTC(year, month - 1, 0, 12, 0, 0)
      );
      const toDay = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Jakarta",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(lastDayPrev);
      const fromDay = `${toDay.slice(0, 7)}-01`;
      return { fromDay, toDay };
    }
  }
}

/**
 * Resolve parameter → rentang efektif.
 * - preset non-kustom → rentang preset (from/to diabaikan).
 * - preset "custom" → from/to; keduanya wajib valid & tidak boleh
 *   terbalik (bila terbalik ditukar). Invalid → fallback "this_month".
 */
export function resolveReportRange(
  params: ReportParams,
  todayISO: string = jakartaTodayISO()
): ReportRange {
  if (params.preset !== "custom") {
    return { ...presetRange(params.preset, todayISO), preset: params.preset };
  }

  if (params.fromDay && params.toDay) {
    const fromDay = params.fromDay <= params.toDay ? params.fromDay : params.toDay;
    const toDay = params.fromDay <= params.toDay ? params.toDay : params.fromDay;
    return { fromDay, toDay, preset: "custom" };
  }

  // custom tanpa tanggal lengkap → fallback preset default
  return { ...presetRange("this_month", todayISO), preset: "custom" };
}

/** Label rentang untuk UI, mis. "1 Okt – 28 Okt 2026". */
export function reportRangeLabel(range: ReportRange): string {
  const fmt = new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  const from = fmt.format(new Date(`${range.fromDay}T12:00:00+07:00`));
  const to = fmt.format(new Date(`${range.toDay}T12:00:00+07:00`));
  return from === to ? from : `${from} – ${to}`;
}
