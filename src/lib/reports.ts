import {
  dayLabel,
  isoToStartOfDayUTC,
  jakartaDaysAgoN,
  jakartaMonthISO,
  jakartaTodayISO,
  toJakartaDayISO,
} from "@/lib/time";
import { getPaymentLabel } from "@/lib/format";

/**
 * LAPORAN (Tahap 6) — logika murni, tanpa Supabase/React sehingga mudah diuji.
 * Semua angka dihitung dari transaksi berstatus 'completed' dan memakai
 * kalender Asia/Jakarta (WIB).
 */

export type ReportRangeKey = "7d" | "30d" | "this-month" | "last-month" | "custom";

/** Filter tambahan laporan (opsional) */
export const REPORT_PAYMENT_FILTERS = ["cash", "transfer", "qris", "ewallet"] as const;
export const REPORT_SOURCE_FILTERS = ["pos", "ai_chat", "ai_order", "receipt_scan", "manual"] as const;

export interface ReportFilters {
  payment: (typeof REPORT_PAYMENT_FILTERS)[number] | null;
  source: (typeof REPORT_SOURCE_FILTERS)[number] | null;
}

function firstParam(v: unknown): string {
  return (Array.isArray(v) ? v[0] : v) as string ?? "";
}

/** Parameter URL → filter metode bayar & sumber (nilai asing diabaikan). */
export function parseReportFilters(params: Record<string, unknown>): ReportFilters {
  const payment = firstParam(params.payment);
  const source = firstParam(params.source);
  return {
    payment: (REPORT_PAYMENT_FILTERS as readonly string[]).includes(payment)
      ? (payment as ReportFilters["payment"])
      : null,
    source: (REPORT_SOURCE_FILTERS as readonly string[]).includes(source)
      ? (source as ReportFilters["source"])
      : null,
  };
}

/** Query string yang mempertahankan filter (untuk tautan rentang & export) */
export function reportQuery(
  range: ReportRange,
  filters: ReportFilters,
  override?: Partial<Record<"range", string>>
): string {
  const q = new URLSearchParams();
  if (range.key === "custom" && !override?.range) {
    q.set("from", range.fromDay);
    q.set("to", range.toDay);
  } else {
    q.set("range", override?.range ?? range.key);
  }
  if (filters.payment) q.set("payment", filters.payment);
  if (filters.source) q.set("source", filters.source);
  return q.toString();
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export interface ReportRange {
  key: ReportRangeKey;
  label: string;
  /** "yyyy-MM-dd" inklusif */
  fromDay: string;
  /** "yyyy-MM-dd" inklusif */
  toDay: string;
}

export const REPORT_RANGE_OPTIONS: ReadonlyArray<{ key: ReportRangeKey; label: string }> = [
  { key: "7d", label: "7 hari terakhir" },
  { key: "30d", label: "30 hari terakhir" },
  { key: "this-month", label: "Bulan ini" },
  { key: "last-month", label: "Bulan lalu" },
];

/** Hari terakhir (1..31) pada bulan "yyyy-MM" */
function lastDayOfMonth(monthISO: string): number {
  const [y, m] = monthISO.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** "yyyy-MM" bulan sebelum monthISO */
function previousMonth(monthISO: string): string {
  const [y, m] = monthISO.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

/**
 * Parameter URL → rentang laporan. Nilai tak dikenal → 30 hari terakhir.
 * `from` + `to` (YYYY-MM-DD) yang valid membentuk rentang kustom (maks 366
 * hari; tanggal masa depan dipotong ke hari ini) dan menggantikan preset.
 */
export function resolveReportRange(raw: unknown, from?: unknown, to?: unknown): ReportRange {
  const today = jakartaTodayISO();
  if (typeof from === "string" && typeof to === "string" && ISO_DAY.test(from) && ISO_DAY.test(to)) {
    const valid = (d: string) => !Number.isNaN(new Date(`${d}T12:00:00+07:00`).getTime());
    if (valid(from) && valid(to)) {
      let fromDay = from;
      let toDay = to > today ? today : to;
      if (fromDay > toDay) [fromDay, toDay] = [toDay, fromDay];
      if (enumerateDays(fromDay, toDay).length < 366 || fromDay === toDay) {
        return { key: "custom", label: "Rentang kustom", fromDay, toDay };
      }
    }
  }

  const key: ReportRangeKey =
    raw === "7d" || raw === "30d" || raw === "this-month" || raw === "last-month"
      ? raw
      : "30d";
  const label = REPORT_RANGE_OPTIONS.find((o) => o.key === key)?.label ?? "";

  switch (key) {
    case "7d":
      return { key, label, fromDay: jakartaDaysAgoN(6), toDay: today };
    case "this-month":
      return { key, label, fromDay: `${jakartaMonthISO()}-01`, toDay: today };
    case "last-month": {
      const prev = previousMonth(jakartaMonthISO());
      return {
        key,
        label,
        fromDay: `${prev}-01`,
        toDay: `${prev}-${String(lastDayOfMonth(prev)).padStart(2, "0")}`,
      };
    }
    default:
      return { key: "30d", label, fromDay: jakartaDaysAgoN(29), toDay: today };
  }
}

/** Batas query: [awal fromDay, awal hari setelah toDay) dalam ISO UTC */
export function rangeToQueryBounds(range: ReportRange): { gte: string; lt: string } {
  const next = new Date(`${range.toDay}T00:00:00+07:00`);
  next.setUTCDate(next.getUTCDate() + 1);
  return { gte: isoToStartOfDayUTC(range.fromDay), lt: next.toISOString() };
}

export interface ReportRow {
  id?: string;
  type: "income" | "expense";
  title: string;
  quantity: number | null;
  total: number;
  transacted_at: string;
  payment_method?: string | null;
  status?: string;
  source?: string | null;
  discount?: number | null;
}

/** Baris transaction_items untuk analisis produk & laba kotor */
export interface ReportItem {
  transaction_id: string;
  product_name: string;
  quantity: number;
  /** subtotal baris (sebelum diskon transaksi) */
  total: number;
  /** modal per unit saat terjual (snapshot, migration 00010); null = belum diisi */
  unit_cost: number | null;
}

export const WEEKDAY_LABELS = ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"] as const;

export interface ReportData {
  income: number;
  expense: number;
  profit: number;
  transactionCount: number;
  incomeCount: number;
  averageIncome: number;
  discountTotal: number;
  daily: Array<{ day: string; value: number; expense: number }>;
  topProducts: Array<{ rank: number; name: string; sold: number; revenue: number }>;
  paymentBreakdown: Array<{ method: string; total: number; count: number }>;
  sourceBreakdown: Array<{ source: string; total: number; count: number }>;
  topExpenses: Array<{ title: string; total: number; count: number }>;
  byWeekday: Array<{ label: string; income: number; count: number }>;
  byHour: Array<{ hour: number; label: string; income: number; count: number }>;
  bestWeekday: string | null;
  peakHour: string | null;
}

/* ------------------------------------------------------------------ */
/* Perbandingan periode                                                 */
/* ------------------------------------------------------------------ */

/** Rentang sebelumnya dengan panjang hari sama (langsung sebelum `range`). */
export function previousRange(range: ReportRange): ReportRange {
  const length = enumerateDays(range.fromDay, range.toDay).length;
  const prevTo = new Date(`${range.fromDay}T12:00:00+07:00`);
  prevTo.setUTCDate(prevTo.getUTCDate() - 1);
  const prevFrom = new Date(prevTo);
  prevFrom.setUTCDate(prevFrom.getUTCDate() - (length - 1));
  return {
    key: range.key,
    label: "Periode sebelumnya",
    fromDay: toJakartaDayISO(prevFrom),
    toDay: toJakartaDayISO(prevTo),
  };
}

/** Persentase perubahan; null bila pembanding 0 (tidak bermakna). */
export function pctChange(current: number, previous: number): number | null {
  if (!Number.isFinite(previous) || previous === 0) return null;
  return Math.round(((current - previous) / Math.abs(previous)) * 100);
}

/* ------------------------------------------------------------------ */
/* Laba kotor & performa produk (butuh transaction_items)               */
/* ------------------------------------------------------------------ */

export interface ProductPerformance {
  name: string;
  sold: number;
  revenue: number;
  /** null bila modal belum diisi pada seluruh penjualan produk ini */
  profit: number | null;
}

export interface ProfitSummary {
  /** estimasi laba kotor setelah diskon; null bila tidak ada item bermodal */
  grossProfit: number | null;
  /** margin % dari pendapatan item bermodal; null bila tak bisa dihitung */
  marginPct: number | null;
  /** % pendapatan item yang modalnya diketahui (0–100) */
  coveragePct: number;
  products: ProductPerformance[];
}

/**
 * @param items          item transaksi POS periode ini
 * @param discountByTx   diskon per transaction_id (hanya yang punya item)
 */
export function buildProfit(
  items: ReportItem[],
  discountByTx: Map<string, number> = new Map()
): ProfitSummary {
  let knownRevenue = 0;
  let knownCost = 0;
  let allRevenue = 0;
  const perProduct = new Map<
    string,
    { sold: number; revenue: number; profit: number; hasCost: boolean }
  >();

  for (const it of items) {
    const revenue = Number(it.total) || 0;
    const qty = Number(it.quantity) || 0;
    allRevenue += revenue;
    const cur = perProduct.get(it.product_name) ?? {
      sold: 0,
      revenue: 0,
      profit: 0,
      hasCost: false,
    };
    cur.sold += qty;
    cur.revenue += revenue;
    if (it.unit_cost !== null && it.unit_cost !== undefined) {
      const cost = qty * Number(it.unit_cost);
      knownRevenue += revenue;
      knownCost += cost;
      cur.profit += revenue - cost;
      cur.hasCost = true;
    }
    perProduct.set(it.product_name, cur);
  }

  const discounts = [...discountByTx.values()].reduce((s, d) => s + d, 0);
  const hasKnown = knownRevenue > 0 || knownCost > 0;
  const grossProfit = hasKnown ? Math.round(knownRevenue - knownCost - discounts) : null;

  return {
    grossProfit,
    marginPct:
      hasKnown && knownRevenue > 0
        ? Math.round(((knownRevenue - knownCost - discounts) / knownRevenue) * 100)
        : null,
    coveragePct: allRevenue > 0 ? Math.round((knownRevenue / allRevenue) * 100) : 0,
    products: [...perProduct.entries()]
      .map(([name, v]) => ({
        name,
        sold: Math.round(v.sold * 100) / 100,
        revenue: Math.round(v.revenue),
        profit: v.hasCost ? Math.round(v.profit) : null,
      }))
      .sort((a, b) => b.revenue - a.revenue),
  };
}

/**
 * Gabungkan peringkat produk dari item POS (nama produk asli) dengan
 * pemasukan non-POS yang tidak punya item (dikelompokkan per judul).
 */
export function combineProductRanking(
  fromItems: ProductPerformance[],
  rows: ReportRow[],
  txIdsWithItems: Set<string>
): ProductPerformance[] {
  const merged = new Map<string, ProductPerformance>();
  for (const p of fromItems) merged.set(p.name, { ...p });

  for (const r of rows) {
    if (r.type !== "income" || r.status === "void" || r.status === "draft") continue;
    if (r.id && txIdsWithItems.has(r.id)) continue;
    const cur = merged.get(r.title) ?? { name: r.title, sold: 0, revenue: 0, profit: null };
    cur.sold += Number(r.quantity ?? 1) || 0;
    cur.revenue += Math.round(Number(r.total) || 0);
    merged.set(r.title, cur);
  }
  return [...merged.values()].sort((a, b) => b.revenue - a.revenue).slice(0, 10);
}

/** Jam (0–23) dan indeks hari (0 = Senin) menurut WIB */
function jakartaHourAndWeekday(iso: string): { hour: number; weekday: number } {
  const d = new Date(iso);
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Jakarta",
      hour: "2-digit",
      hour12: false,
    }).format(d)
  );
  const wd = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Jakarta",
    weekday: "short",
  }).format(d);
  const order = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  return { hour: hour === 24 ? 0 : hour, weekday: Math.max(0, order.indexOf(wd)) };
}

/** Daftar hari "yyyy-MM-dd" dari fromDay s.d. toDay (inklusif), maks 366 */
export function enumerateDays(fromDay: string, toDay: string): string[] {
  const days: string[] = [];
  const cursor = new Date(`${fromDay}T12:00:00+07:00`);
  const end = new Date(`${toDay}T12:00:00+07:00`);
  while (cursor <= end && days.length < 366) {
    days.push(toJakartaDayISO(cursor));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return days;
}

export function buildReport(rows: ReportRow[], range: ReportRange): ReportData {
  // Guard R1: hanya transaksi completed yang dihitung
  const counted = rows.filter((r) => r.status !== "draft" && r.status !== "void");

  let income = 0;
  let expense = 0;
  let incomeCount = 0;
  let discountTotal = 0;
  const days = enumerateDays(range.fromDay, range.toDay);
  const perDay = new Map<string, number>(days.map((d) => [d, 0]));
  const perDayExpense = new Map<string, number>(days.map((d) => [d, 0]));
  const qty = new Map<string, number>();
  const revenue = new Map<string, number>();
  const payments = new Map<string, { total: number; count: number }>();
  const sources = new Map<string, { total: number; count: number }>();
  const expenseByTitle = new Map<string, { total: number; count: number }>();
  const weekday = WEEKDAY_LABELS.map((label) => ({ label, income: 0, count: 0 }));
  const hours = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    label: `${String(hour).padStart(2, "0")}.00`,
    income: 0,
    count: 0,
  }));

  for (const row of counted) {
    const total = Number(row.total) || 0;
    const day = toJakartaDayISO(row.transacted_at);
    if (row.type === "income") {
      income += total;
      incomeCount += 1;
      discountTotal += Number(row.discount ?? 0) || 0;
      if (perDay.has(day)) perDay.set(day, (perDay.get(day) ?? 0) + total);
      qty.set(row.title, (qty.get(row.title) ?? 0) + Number(row.quantity ?? 1));
      revenue.set(row.title, (revenue.get(row.title) ?? 0) + total);
      const method = row.payment_method || "cash";
      const cur = payments.get(method) ?? { total: 0, count: 0 };
      payments.set(method, { total: cur.total + total, count: cur.count + 1 });
      const src = row.source || "manual";
      const s = sources.get(src) ?? { total: 0, count: 0 };
      sources.set(src, { total: s.total + total, count: s.count + 1 });
      const { hour, weekday: wd } = jakartaHourAndWeekday(row.transacted_at);
      weekday[wd].income += total;
      weekday[wd].count += 1;
      hours[hour].income += total;
      hours[hour].count += 1;
    } else {
      expense += total;
      if (perDayExpense.has(day)) perDayExpense.set(day, (perDayExpense.get(day) ?? 0) + total);
      const e = expenseByTitle.get(row.title) ?? { total: 0, count: 0 };
      expenseByTitle.set(row.title, { total: e.total + total, count: e.count + 1 });
    }
  }

  const bestWd = [...weekday].sort((a, b) => b.income - a.income)[0];
  const bestHour = [...hours].sort((a, b) => b.income - a.income)[0];

  const topProducts = [...qty.entries()]
    .map(([name, sold]) => ({ name, sold, revenue: Math.round(revenue.get(name) ?? 0) }))
    .sort((a, b) => b.sold - a.sold || b.revenue - a.revenue)
    .slice(0, 10)
    .map((p, i) => ({ rank: i + 1, ...p }));

  return {
    income,
    expense,
    profit: income - expense,
    transactionCount: counted.length,
    incomeCount,
    averageIncome: incomeCount > 0 ? Math.round(income / incomeCount) : 0,
    discountTotal: Math.round(discountTotal),
    daily: [...perDay.entries()].map(([day, value]) => ({
      day: dayLabel(day),
      value: Math.round(value),
      expense: Math.round(perDayExpense.get(day) ?? 0),
    })),
    topProducts,
    paymentBreakdown: [...payments.entries()]
      .map(([method, v]) => ({ method, total: Math.round(v.total), count: v.count }))
      .sort((a, b) => b.total - a.total),
    sourceBreakdown: [...sources.entries()]
      .map(([source, v]) => ({ source, total: Math.round(v.total), count: v.count }))
      .sort((a, b) => b.total - a.total),
    topExpenses: [...expenseByTitle.entries()]
      .map(([title, v]) => ({ title, total: Math.round(v.total), count: v.count }))
      .sort((a, b) => b.total - a.total)
      .slice(0, 5),
    byWeekday: weekday.map((w) => ({ ...w, income: Math.round(w.income) })),
    byHour: hours.map((h) => ({ ...h, income: Math.round(h.income) })),
    bestWeekday: bestWd && bestWd.income > 0 ? bestWd.label : null,
    peakHour: bestHour && bestHour.income > 0 ? bestHour.label : null,
  };
}

/** Escape satu sel CSV (+ netralisasi formula spreadsheet: = + - @) */
function csvCell(value: unknown): string {
  let text = String(value ?? "");
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[";\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * Baris transaksi → teks CSV (BOM ditambahkan pemanggil). Pemisah `;` karena
 * Excel berlokal Indonesia memakai koma sebagai tanda desimal: file berpemisah
 * koma terbuka menumpuk di satu kolom.
 */
export function transactionsToCsv(
  rows: Array<ReportRow & { id?: string }>
): string {
  const header = ["Tanggal", "Jenis", "Keterangan", "Jumlah", "Metode", "Total"];
  const lines = rows.map((r) =>
    [
      toJakartaDayISO(r.transacted_at),
      r.type === "income" ? "Pemasukan" : "Pengeluaran",
      r.title,
      r.quantity ?? 1,
      r.payment_method ? getPaymentLabel(r.payment_method) : "",
      Math.round(Number(r.total) || 0),
    ]
      .map(csvCell)
      .join(";")
  );
  return [header.join(";"), ...lines].join("\r\n");
}
