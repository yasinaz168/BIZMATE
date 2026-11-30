import { toJakartaDayISO, dayLabel } from "@/lib/time";
import type { ReportRange } from "./params";

/**
 * =====================================================================
 * AGREGASI LAPORAN — murni, tanpa query/DB (semua bisa diuji Vitest).
 * =====================================================================
 * Aturan yang dijaga (sama dengan dashboard & ringkasan transaksi):
 * - HANYA baris berstatus 'completed' (atau status absen pada data lama)
 *   yang dihitung — draft & void di-skip di lapisan kedua di atas filter
 *   query `.eq("status","completed")`.
 * - Semua pembagian hari/bulan memakai kalender Asia/Jakarta.
 * - Rentang ≤ DAILY_MAX_DAYS hari → bucket harian; lebih panjang →
 *   bucket bulanan (label "Okt 2026") agar grafik tetap terbaca.
 */

/** Ambang jumlah hari untuk beralih dari bucket harian ke bulanan. */
export const DAILY_MAX_DAYS = 62;

export interface ReportRow {
  id?: unknown;
  title?: unknown;
  type?: unknown;
  quantity?: unknown;
  unit_price?: unknown;
  total?: unknown;
  transacted_at?: unknown;
  payment_method?: unknown;
  source?: unknown;
  status?: unknown;
}

export interface ReportSummary {
  income: number;
  expense: number;
  /** income - expense (bisa negatif) */
  net: number;
  transactionCount: number;
  incomeCount: number;
  expenseCount: number;
}

export interface ReportBucket {
  /** kunci stabil: "yyyy-MM-dd" (harian) atau "yyyy-MM" (bulanan) */
  key: string;
  /** label sumbu: "17 Okt" atau "Okt 2026" */
  label: string;
  income: number;
  expense: number;
}

export interface ReportTopProduct {
  name: string;
  /** total kuantitas terjual (baris pemasukan) */
  quantity: number;
  revenue: number;
}

export interface ReportPaymentSlice {
  method: string;
  total: number;
}

export interface ReportTransactionItem {
  id: string;
  dateLabel: string;
  title: string;
  type: "income" | "expense";
  paymentLabel: string;
  source: string;
  total: number;
}

export interface ReportData {
  range: ReportRange;
  summary: ReportSummary;
  /** true = bucket per hari; false = per bulan */
  daily: boolean;
  buckets: ReportBucket[];
  topProducts: ReportTopProduct[];
  /** rincian pemasukan per metode pembayaran */
  paymentBreakdown: ReportPaymentSlice[];
  /** transaksi terbaru dalam rentang (maks 15, urut terbaru) */
  transactions: ReportTransactionItem[];
  /** true bila query terpotong batas baris — angka = SEBAGIAN data */
  truncated: boolean;
}

function toNumber(value: unknown): number {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function toText(value: unknown, fallback = ""): string {
  return typeof value === "string" && value !== "" ? value : fallback;
}

/** Daftar hari "yyyy-MM-dd" inklusif dari fromDay..toDay. */
export function enumerateDays(fromDay: string, toDay: string): string[] {
  const days: string[] = [];
  const start = new Date(`${fromDay}T00:00:00+07:00`).getTime();
  const end = new Date(`${toDay}T00:00:00+07:00`).getTime();
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return days;
  // batas pengaman: preset/custom wajar tidak akan melewati 400 hari
  // pada bucket harian (ambang harian adalah 62) — loop tetap dibatasi.
  for (let t = start; t <= end && days.length < 400; t += 24 * 60 * 60 * 1000) {
    days.push(
      new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Jakarta",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date(t))
    );
  }
  return days;
}

/** Daftar bulan "yyyy-MM" inklusif dari fromDay..toDay. */
export function enumerateMonths(fromDay: string, toDay: string): string[] {
  const months: string[] = [];
  const startKey = fromDay.slice(0, 7);
  const endKey = toDay.slice(0, 7);
  let [y, m] = startKey.split("-").map(Number);
  const [ey, em] = endKey.split("-").map(Number);
  // batas pengaman 240 bulan (20 tahun)
  for (let i = 0; i < 240 && (y < ey || (y === ey && m <= em)); i += 1) {
    months.push(`${y}-${String(m).padStart(2, "0")}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return months;
}

const MONTH_LABEL_ID = [
  "Jan", "Feb", "Mar", "Apr", "Mei", "Jun",
  "Jul", "Agu", "Sep", "Okt", "Nov", "Des",
];

function monthLabel(monthKey: string): string {
  const [y, m] = monthKey.split("-").map(Number);
  return `${MONTH_LABEL_ID[m - 1] ?? "?"} ${y}`;
}

/** Tanggal transaksi → label "28 Okt 2026" kalender Jakarta. */
export function reportDateLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "-";
  return new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(date);
}

/**
 * Agregasi baris transaksi mentah → ReportData.
 * `rows` boleh berisi baris draft/void — di-skip di sini (guard R1).
 */
export function aggregateReport(
  rows: ReadonlyArray<ReportRow>,
  range: ReportRange,
  options?: { truncated?: boolean; maxListItems?: number }
): ReportData {
  const truncated = options?.truncated ?? false;
  const maxList = options?.maxListItems ?? 15;

  const counted = rows.filter(
    (row) => row.status !== "draft" && row.status !== "void"
  );

  /* ---------- ringkasan ---------- */
  let income = 0;
  let expense = 0;
  let incomeCount = 0;
  let expenseCount = 0;

  /* ---------- bucket harian/bulanan ---------- */
  const dayCount = enumerateDays(range.fromDay, range.toDay).length;
  const daily = dayCount > 0 && dayCount <= DAILY_MAX_DAYS;
  const bucketKeys = daily
    ? enumerateDays(range.fromDay, range.toDay)
    : enumerateMonths(range.fromDay, range.toDay);
  const bucketMap = new Map<string, { income: number; expense: number }>(
    bucketKeys.map((k) => [k, { income: 0, expense: 0 }])
  );

  /* ---------- produk terlaris (pemasukan) & metode bayar ---------- */
  const productQty = new Map<string, number>();
  const productRevenue = new Map<string, number>();
  const paymentMap = new Map<string, number>();

  /* ---------- daftar transaksi terbaru ---------- */
  const list: Array<ReportTransactionItem & { sortKey: string }> = [];

  for (const row of counted) {
    const type = row.type === "expense" ? "expense" : row.type === "income" ? "income" : null;
    const total = toNumber(row.total);
    const iso = toText(row.transacted_at);
    // toJakartaDayISO melempar error untuk Date invalid — saring dulu
    const parsedDate = iso ? new Date(iso) : null;
    const dayKey =
      parsedDate && !Number.isNaN(parsedDate.getTime())
        ? toJakartaDayISO(parsedDate)
        : "";
    const monthKey = dayKey.slice(0, 7);
    const bucketKey = daily ? dayKey : monthKey;
    const bucket = bucketMap.get(bucketKey);

    if (type === "income") {
      income += total;
      incomeCount += 1;
      if (bucket) bucket.income += total;
      const qty = toNumber(row.quantity ?? 1) || 1;
      const title = toText(row.title, "(tanpa keterangan)");
      productQty.set(title, (productQty.get(title) ?? 0) + qty);
      productRevenue.set(title, (productRevenue.get(title) ?? 0) + total);
      const method = toText(row.payment_method, "Lainnya");
      paymentMap.set(method, (paymentMap.get(method) ?? 0) + total);
    } else if (type === "expense") {
      expense += total;
      expenseCount += 1;
      if (bucket) bucket.expense += total;
    } else {
      continue; // jenis tak dikenal tidak masuk agregasi apa pun
    }

    if (iso) {
      list.push({
        id: toText(row.id),
        dateLabel: reportDateLabel(iso),
        title: toText(row.title, "(tanpa keterangan)"),
        type,
        paymentLabel: toText(row.payment_method),
        source: toText(row.source),
        total,
        sortKey: iso,
      });
    }
  }

  const buckets: ReportBucket[] = bucketKeys.map((key) => {
    const b = bucketMap.get(key) ?? { income: 0, expense: 0 };
    return {
      key,
      label: daily ? dayLabel(key) : monthLabel(key),
      income: Math.round(b.income),
      expense: Math.round(b.expense),
    };
  });

  const topProducts: ReportTopProduct[] = [...productQty.entries()]
    .map(([name, qty]) => ({
      name,
      quantity: qty,
      revenue: Math.round(productRevenue.get(name) ?? 0),
    }))
    .sort((a, b) => b.quantity - a.quantity || b.revenue - a.revenue)
    .slice(0, 5);

  const paymentBreakdown: ReportPaymentSlice[] = [...paymentMap.entries()]
    .map(([method, total]) => ({ method, total: Math.round(total) }))
    .sort((a, b) => b.total - a.total);

  const transactions = list
    .sort((a, b) => (a.sortKey < b.sortKey ? 1 : a.sortKey > b.sortKey ? -1 : 0))
    .slice(0, maxList)
    .map(({ sortKey: _sortKey, ...item }) => item);

  return {
    range,
    summary: {
      income: Math.round(income),
      expense: Math.round(expense),
      net: Math.round(income - expense),
      transactionCount: incomeCount + expenseCount,
      incomeCount,
      expenseCount,
    },
    daily,
    buckets,
    topProducts,
    paymentBreakdown,
    transactions,
    truncated,
  };
}
