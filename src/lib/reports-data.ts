import type { SupabaseClient } from "@supabase/supabase-js";
import { logDbError } from "@/lib/server-log";
import type { ReportFilters, ReportItem, ReportRow } from "@/lib/reports";

/**
 * Pengambilan data laporan (server). Tahan terhadap database yang BELUM
 * menjalankan migration 00008: kolom baru (discount, unit_cost) yang
 * hilang tidak merusak laporan — fitur terkait (laba kotor, diskon)
 * otomatis tidak ditampilkan.
 */

/** Batas baris per laporan — melindungi server dari query tanpa batas */
export const REPORT_MAX_ROWS = 5000;

interface Bounds {
  gte: string;
  lt: string;
}

export async function fetchReportRows(
  supabase: SupabaseClient,
  businessId: string,
  bounds: Bounds,
  filters: ReportFilters = { payment: null, source: null }
): Promise<{ rows: ReportRow[]; failed: boolean; hasDiscountColumn: boolean }> {
  const base = "id, type, title, quantity, total, transacted_at, payment_method, status, source";

  const run = (columns: string) => {
    let q = supabase
      .from("transactions")
      .select(columns)
      .eq("business_id", businessId)
      .eq("status", "completed")
      .gte("transacted_at", bounds.gte)
      .lt("transacted_at", bounds.lt);
    if (filters.payment) q = q.eq("payment_method", filters.payment);
    if (filters.source) q = q.eq("source", filters.source);
    return q.order("transacted_at", { ascending: false }).limit(REPORT_MAX_ROWS);
  };

  let res = await run(`${base}, discount`);
  let hasDiscountColumn = true;
  if (res.error) {
    // migration 00008 belum dijalankan → baca tanpa kolom diskon
    hasDiscountColumn = false;
    res = await run(base);
  }
  if (res.error) {
    logDbError({ route: "laporan", table: "transactions", op: "select" }, res.error);
    return { rows: [], failed: true, hasDiscountColumn };
  }
  return {
    rows: (res.data ?? []) as unknown as ReportRow[],
    failed: false,
    hasDiscountColumn,
  };
}

export async function fetchReportItems(
  supabase: SupabaseClient,
  businessId: string,
  bounds: Bounds
): Promise<{ items: ReportItem[]; hasCostColumn: boolean }> {
  // TANPA embed/join ke transactions: transaction_items punya lebih dari satu
  // relasi ke transactions (PGRST201). Item POS dibuat bersamaan dengan
  // transaksinya, jadi created_at dipakai sebagai batas waktu; pemanggil
  // menyaring ke transaksi 'completed' memakai id (lihat filterItemsToTransactions).
  const run = (columns: string) =>
    supabase
      .from("transaction_items")
      .select(columns)
      .eq("business_id", businessId)
      .gte("created_at", bounds.gte)
      .lt("created_at", bounds.lt)
      .limit(REPORT_MAX_ROWS * 3);

  let hasCostColumn = true;
  let res = await run("transaction_id, product_name, quantity, total, unit_cost");
  if (res.error) {
    hasCostColumn = false;
    res = await run("transaction_id, product_name, quantity, total");
  }
  if (res.error) {
    logDbError({ route: "laporan", table: "transaction_items", op: "select" }, res.error);
    return { items: [], hasCostColumn: false };
  }

  const items = ((res.data ?? []) as unknown as Array<Record<string, unknown>>).map((r) => ({
    transaction_id: String(r.transaction_id),
    product_name: String(r.product_name ?? "-"),
    quantity: Number(r.quantity) || 0,
    total: Number(r.total) || 0,
    unit_cost:
      r.unit_cost === null || r.unit_cost === undefined ? null : Number(r.unit_cost),
  }));
  return { items, hasCostColumn };
}

/** Total ringkas periode pembanding (tanpa rincian) */
export async function fetchPeriodTotals(
  supabase: SupabaseClient,
  businessId: string,
  bounds: Bounds,
  filters: ReportFilters = { payment: null, source: null }
): Promise<{ income: number; expense: number; count: number }> {
  let q = supabase
    .from("transactions")
    .select("type, total")
    .eq("business_id", businessId)
    .eq("status", "completed")
    .gte("transacted_at", bounds.gte)
    .lt("transacted_at", bounds.lt);
  if (filters.payment) q = q.eq("payment_method", filters.payment);
  if (filters.source) q = q.eq("source", filters.source);
  const { data, error } = await q.limit(REPORT_MAX_ROWS);

  if (error) {
    logDbError({ route: "laporan", table: "transactions", op: "select", step: "periode pembanding" }, error);
    return { income: 0, expense: 0, count: 0 };
  }
  let income = 0;
  let expense = 0;
  for (const r of (data ?? []) as Array<{ type: string; total: unknown }>) {
    if (r.type === "income") income += Number(r.total) || 0;
    else expense += Number(r.total) || 0;
  }
  return { income, expense, count: (data ?? []).length };
}

/** Jumlah transaksi dibatalkan pada periode (info transparansi) */
export async function fetchVoidCount(
  supabase: SupabaseClient,
  businessId: string,
  bounds: Bounds
): Promise<number> {
  const { count, error } = await supabase
    .from("transactions")
    .select("id", { count: "exact", head: true })
    .eq("business_id", businessId)
    .eq("status", "void")
    .gte("transacted_at", bounds.gte)
    .lt("transacted_at", bounds.lt);
  return error ? 0 : (count ?? 0);
}
