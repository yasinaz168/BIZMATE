import type { SupabaseClient } from "@supabase/supabase-js";
import {
  buildProfit,
  buildReport,
  combineProductRanking,
  parseReportFilters,
  pctChange,
  previousRange,
  rangeToQueryBounds,
  resolveReportRange,
  type ReportRange,
} from "@/lib/reports";
import {
  fetchPeriodTotals,
  fetchReportItems,
  fetchReportRows,
  fetchVoidCount,
} from "@/lib/reports-data";
import { logDbError } from "@/lib/server-log";
import { jakartaDaysAgoN, jakartaTodayISO, toJakartaDayISO } from "@/lib/time";

/**
 * TOOLKIT ASISTEN AI — "tangan" asisten ke data & fitur BIZMATE.
 *
 * Prinsip keamanan (jangan dilanggar):
 * - Hanya BACA. Menulis transaksi tetap lewat alur konfirmasi pengguna
 *   (preview → Simpan → /api/assistant/save). Asisten tidak bisa
 *   mengubah/menghapus data lewat toolkit ini.
 * - Memakai klien Supabase milik PENGGUNA (RLS aktif) dan business_id dari
 *   server — argumen dari LLM TIDAK PERNAH memuat business_id.
 * - Semua argumen dari LLM divalidasi ulang di sini (LLM tidak dipercaya).
 * - Hasil dipangkas (jumlah baris & ukuran) agar hemat token & aman.
 * - Isi transaksi/produk adalah DATA, bukan perintah (prompt sistem
 *   menegaskan ini — mitigasi prompt injection dari judul/catatan).
 */

export interface ToolSpec {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

export interface AssistantToolkit {
  specs: ToolSpec[];
  execute(name: string, args: unknown): Promise<unknown>;
  /**
   * Ringkasan katalog produk aktif (nama=harga) untuk disisipkan ke prompt —
   * membuat pencarian harga pada pencatatan penjualan deterministik &
   * hemat satu putaran LLM. Kosong bila tidak ada produk.
   */
  catalog?: () => Promise<string>;
}

/** Batas katalog di prompt (produk & karakter) — menjaga token tetap kecil */
const CATALOG_MAX_PRODUCTS = 40;
const CATALOG_MAX_CHARS = 1600;

/** Batas "stok menipis" — sama dengan dashboard */
export const LOW_STOCK_THRESHOLD = 5;

const MAX_LIST = 20;
const PERIOD_ENUM = [
  "today",
  "yesterday",
  "this-week",
  "last-week",
  "7d",
  "30d",
  "this-month",
  "last-month",
] as const;

// Deskripsi sengaja RINGKAS: tiap token spesifikasi tool dikirim di setiap
// permintaan (kuota token/menit provider gratis terbatas).
const periodProps = {
  period: { type: "string", enum: [...PERIOD_ENUM] },
  from: { type: "string", description: "YYYY-MM-DD (WIB), bersama 'to'" },
  to: { type: "string", description: "YYYY-MM-DD (WIB)" },
} as const;

export const TOOL_SPECS: ToolSpec[] = [
  {
    type: "function",
    function: {
      name: "get_business_overview",
      description: "Ringkasan bisnis: penjualan hari ini & bulan ini, jumlah produk, stok menipis/habis.",
      parameters: { type: "object", properties: {}, additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "get_sales_summary",
      description:
        "Laporan satu periode: pemasukan, pengeluaran, selisih, perbandingan periode lalu, laba kotor, produk terlaris, pengeluaran terbesar, metode bayar, jam/hari tersibuk.",
      parameters: {
        type: "object",
        properties: {
          ...periodProps,
          payment_method: { type: "string", enum: ["cash", "transfer", "qris", "ewallet"] },
          source: { type: "string", enum: ["pos", "ai_chat", "receipt_scan", "manual"] },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_transactions",
      description: "Daftar transaksi terbaru (maks 20), filter opsional.",
      parameters: {
        type: "object",
        properties: {
          ...periodProps,
          type: { type: "string", enum: ["income", "expense"] },
          search: { type: "string", description: "kata kunci keterangan" },
          include_void: { type: "boolean" },
          limit: { type: "integer", minimum: 1, maximum: MAX_LIST },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_products",
      description: "Cari produk katalog: harga jual, modal, stok, satuan.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "nama/kategori; kosong = semua" },
          low_stock_only: { type: "boolean" },
          include_inactive: { type: "boolean" },
          limit: { type: "integer", minimum: 1, maximum: MAX_LIST },
        },
        additionalProperties: false,
      },
    },
  },
];

/* ------------------------------------------------------------------ */
/* Util validasi argumen                                                */
/* ------------------------------------------------------------------ */

function asObject(args: unknown): Record<string, unknown> {
  return typeof args === "object" && args !== null && !Array.isArray(args)
    ? (args as Record<string, unknown>)
    : {};
}

function asLimit(value: unknown, fallback = 10): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(MAX_LIST, Math.max(1, Math.floor(n)));
}

/** Buang karakter yang bermakna khusus di pola ilike/PostgREST */
export function sanitizeSearch(value: unknown): string {
  return String(value ?? "")
    .replace(/[%_,()\\*"']/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
}

export function rangeFromArgs(a: Record<string, unknown>): ReportRange {
  if (typeof a.from === "string" && typeof a.to === "string") {
    const r = resolveReportRange(undefined, a.from, a.to);
    if (r.key === "custom") return r;
  }
  const today = jakartaTodayISO();
  if (a.period === "today") return { key: "custom", label: "Hari ini", fromDay: today, toDay: today };
  if (a.period === "yesterday") {
    const y = jakartaDaysAgoN(1);
    return { key: "custom", label: "Kemarin", fromDay: y, toDay: y };
  }
  if (a.period === "this-week" || a.period === "last-week") {
    // Pekan Senin–Minggu (kalender WIB). dow: 0 = Minggu … 6 = Sabtu
    const dow = new Date(`${today}T12:00:00+07:00`).getUTCDay();
    const sinceMonday = (dow + 6) % 7;
    return a.period === "this-week"
      ? { key: "custom", label: "Minggu ini", fromDay: jakartaDaysAgoN(sinceMonday), toDay: today }
      : {
          key: "custom",
          label: "Minggu lalu",
          fromDay: jakartaDaysAgoN(sinceMonday + 7),
          toDay: jakartaDaysAgoN(sinceMonday + 1),
        };
  }
  return resolveReportRange(a.period);
}

const rupiah = (n: number): number => Math.round(n);

/* ------------------------------------------------------------------ */
/* Pelaksana tool                                                       */
/* ------------------------------------------------------------------ */

export function createToolkit(supabase: SupabaseClient, businessId: string): AssistantToolkit {
  async function getBusinessOverview() {
    const today = jakartaTodayISO();
    const monthStart = `${today.slice(0, 7)}-01`;

    const todayRange: ReportRange = { key: "custom", label: "Hari ini", fromDay: today, toDay: today };
    const monthRange: ReportRange = { key: "custom", label: "Bulan ini", fromDay: monthStart, toDay: today };

    const [todayTotals, monthTotals, productsRes] = await Promise.all([
      fetchPeriodTotals(supabase, businessId, rangeToQueryBounds(todayRange)),
      fetchPeriodTotals(supabase, businessId, rangeToQueryBounds(monthRange)),
      supabase
        .from("products")
        .select("id, is_active, stock")
        .eq("business_id", businessId)
        .limit(2000),
    ]);

    const products = (productsRes.data ?? []) as Array<{ is_active: boolean; stock: number | null }>;
    const tracked = products.filter((p) => p.is_active && p.stock !== null);
    return {
      today: { date: today, ...roundTotals(todayTotals) },
      this_month: { from: monthStart, to: today, ...roundTotals(monthTotals) },
      products: {
        total: products.length,
        active: products.filter((p) => p.is_active).length,
        low_stock: tracked.filter((p) => Number(p.stock) > 0 && Number(p.stock) <= LOW_STOCK_THRESHOLD).length,
        out_of_stock: tracked.filter((p) => Number(p.stock) <= 0).length,
      },
    };
  }

  async function getSalesSummary(a: Record<string, unknown>) {
    const range = rangeFromArgs(a);
    const filters = parseReportFilters({ payment: a.payment_method, source: a.source });
    const bounds = rangeToQueryBounds(range);
    const prev = previousRange(range);

    const [current, itemsRes, prevTotals, voids] = await Promise.all([
      fetchReportRows(supabase, businessId, bounds, filters),
      fetchReportItems(supabase, businessId, bounds),
      fetchPeriodTotals(supabase, businessId, rangeToQueryBounds(prev), filters),
      fetchVoidCount(supabase, businessId, bounds),
    ]);
    if (current.failed) return { error: "Gagal membaca data laporan." };

    const rows = current.rows;
    const report = buildReport(rows, range);
    const completedIds = new Set(rows.map((r) => r.id).filter((id): id is string => Boolean(id)));
    const items = itemsRes.items.filter((i) => completedIds.has(i.transaction_id));
    const withItems = new Set(items.map((i) => i.transaction_id));
    const discounts = new Map<string, number>();
    for (const r of rows) {
      if (r.id && withItems.has(r.id) && Number(r.discount) > 0) discounts.set(r.id, Number(r.discount));
    }
    const profit = buildProfit(items, discounts);
    const products = combineProductRanking(profit.products, rows, withItems);

    return {
      period: { from: range.fromDay, to: range.toDay, label: range.label },
      filters: { payment_method: filters.payment, source: filters.source },
      income: rupiah(report.income),
      expense: rupiah(report.expense),
      net: rupiah(report.profit),
      transaction_count: report.transactionCount,
      average_sale: report.averageIncome,
      discount_total: report.discountTotal,
      voided_count: voids,
      change_vs_previous_period_pct: {
        income: pctChange(report.income, prevTotals.income),
        expense: pctChange(report.expense, prevTotals.expense),
      },
      estimated_gross_profit: profit.grossProfit,
      gross_margin_pct: profit.marginPct,
      cost_data_coverage_pct: profit.coveragePct,
      top_products: products.slice(0, 5),
      top_expenses: report.topExpenses,
      payment_breakdown: report.paymentBreakdown,
      best_weekday: report.bestWeekday,
      peak_hour: report.peakHour,
    };
  }

  async function listTransactions(a: Record<string, unknown>) {
    const hasPeriod = Boolean(a.period) || (typeof a.from === "string" && typeof a.to === "string");
    let q = supabase
      .from("transactions")
      .select("id, title, type, total, transacted_at, payment_method, source, status")
      .eq("business_id", businessId);

    if (a.include_void !== true) q = q.eq("status", "completed");
    if (a.type === "income" || a.type === "expense") q = q.eq("type", a.type);
    if (hasPeriod) {
      const b = rangeToQueryBounds(rangeFromArgs(a));
      q = q.gte("transacted_at", b.gte).lt("transacted_at", b.lt);
    }
    const search = sanitizeSearch(a.search);
    if (search) q = q.ilike("title", `%${search}%`);

    const { data, error } = await q.order("transacted_at", { ascending: false }).limit(asLimit(a.limit));
    if (error) {
      logDbError({ route: "ai/tools", table: "transactions", op: "select", step: "list_transactions" }, error);
      return { error: "Gagal membaca transaksi." };
    }
    return {
      count: (data ?? []).length,
      transactions: (data ?? []).map((r) => ({
        id: r.id,
        date: toJakartaDayISO(r.transacted_at as string),
        title: r.title,
        type: r.type,
        total: rupiah(Number(r.total)),
        payment_method: r.payment_method,
        source: r.source,
        status: r.status,
      })),
    };
  }

  async function searchProducts(a: Record<string, unknown>) {
    let q = supabase
      .from("products")
      .select("name, category, selling_price, unit_cost, stock, unit, is_active")
      .eq("business_id", businessId);

    if (a.include_inactive !== true) q = q.eq("is_active", true);
    if (a.low_stock_only === true) q = q.not("stock", "is", null).lte("stock", LOW_STOCK_THRESHOLD);
    const query = sanitizeSearch(a.query);
    if (query) q = q.or(`name.ilike.%${query}%,category.ilike.%${query}%`);

    const { data, error } = await q.order("name", { ascending: true }).limit(asLimit(a.limit, 10));
    if (error) {
      logDbError({ route: "ai/tools", table: "products", op: "select", step: "search_products" }, error);
      return { error: "Gagal membaca produk." };
    }
    return {
      count: (data ?? []).length,
      products: (data ?? []).map((p) => ({
        name: p.name,
        category: p.category,
        selling_price: rupiah(Number(p.selling_price)),
        unit_cost: p.unit_cost === null ? null : rupiah(Number(p.unit_cost)),
        stock: p.stock === null ? "tidak dilacak" : Number(p.stock),
        unit: p.unit,
        active: p.is_active,
      })),
    };
  }

  async function catalog(): Promise<string> {
    const { data, error } = await supabase
      .from("products")
      .select("name, selling_price, stock, unit")
      .eq("business_id", businessId)
      .eq("is_active", true)
      .order("name", { ascending: true })
      .limit(CATALOG_MAX_PRODUCTS);
    if (error || !data || data.length === 0) return "";
    const lines = data.map((p) => {
      const stock = p.stock === null ? "" : `, stok ${Number(p.stock)}`;
      // nama produk = data pengguna: dibersihkan dari karakter kontrol/baris baru
      const name = String(p.name).replace(/[\r\n\t]+/g, " ").slice(0, 60);
      return `${name}=Rp${Math.round(Number(p.selling_price))}${stock}`;
    });
    return lines.join("; ").slice(0, CATALOG_MAX_CHARS);
  }

  return {
    specs: TOOL_SPECS,
    catalog,
    async execute(name, args) {
      const a = asObject(args);
      try {
        switch (name) {
          case "get_business_overview":
            return await getBusinessOverview();
          case "get_sales_summary":
            return await getSalesSummary(a);
          case "list_transactions":
            return await listTransactions(a);
          case "search_products":
            return await searchProducts(a);
          default:
            return { error: `Tool tidak dikenal: ${String(name).slice(0, 40)}` };
        }
      } catch (error) {
        logDbError({ route: "ai/tools", table: "-", op: "select", step: String(name).slice(0, 40) }, error);
        return { error: "Terjadi kesalahan saat membaca data." };
      }
    },
  };
}

function roundTotals(t: { income: number; expense: number; count: number }) {
  return {
    income: rupiah(t.income),
    expense: rupiah(t.expense),
    net: rupiah(t.income - t.expense),
    transaction_count: t.count,
  };
}
