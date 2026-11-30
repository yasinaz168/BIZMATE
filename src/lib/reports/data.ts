import type { SupabaseClient } from "@supabase/supabase-js";
import { isoToStartOfDayUTC } from "@/lib/time";
import { isoDayEndUTC } from "@/lib/transactions/filters";
import { aggregateReport, type ReportData, type ReportRow } from "./aggregate";
import type { ReportRange } from "./params";

/**
 * =====================================================================
 * SUMBER DATA LAPORAN — query transactions milik bisnis (RLS aktif).
 * =====================================================================
 * - business_id = hasil lookup server (owner_id = auth.uid()) — TIDAK
 *   PERNAH dari browser; RLS tetap lapisan kedua di database.
 * - Hanya status 'completed' yang diambil (keputusan produk R1).
 * - Batas baris REPORT_MAX_ROWS: agregasi tetap jujur — `truncated`
 *   ditandai dan UI menampilkan peringatan bahwa angka adalah SEBAGIAN.
 */

export const REPORT_MAX_ROWS = 5000;
export const REPORT_LIST_COLUMNS =
  "id, title, type, quantity, unit_price, total, transacted_at, payment_method, source, status, notes";

export async function getReportData(
  supabase: SupabaseClient,
  businessId: string,
  range: ReportRange
): Promise<{ data: ReportData | null; error: unknown }> {
  const { data, error } = await supabase
    .from("transactions")
    .select(REPORT_LIST_COLUMNS)
    .eq("business_id", businessId)
    .eq("status", "completed")
    .gte("transacted_at", isoToStartOfDayUTC(range.fromDay))
    .lte("transacted_at", isoDayEndUTC(range.toDay))
    .order("transacted_at", { ascending: false })
    .limit(REPORT_MAX_ROWS);

  if (error) return { data: null, error };

  const rows = (data ?? []) as ReportRow[];
  const truncated = rows.length >= REPORT_MAX_ROWS;

  return {
    data: aggregateReport(rows, range, { truncated }),
    error: null,
  };
}

/* ------------------------------------------------------------------ */
/* Export CSV — murni & teruji                                         */
/* ------------------------------------------------------------------ */

export interface CsvTransactionRow {
  transacted_at?: unknown;
  title?: unknown;
  type?: unknown;
  source?: unknown;
  payment_method?: unknown;
  quantity?: unknown;
  unit_price?: unknown;
  total?: unknown;
  notes?: unknown;
  status?: unknown;
}

const CSV_HEADERS = [
  "Tanggal",
  "Keterangan",
  "Jenis",
  "Sumber",
  "Metode",
  "Jumlah",
  "Harga Satuan",
  "Total",
  "Catatan",
] as const;

const SOURCE_LABELS: Record<string, string> = {
  manual: "Manual",
  ai_chat: "AI Chat",
  ai_order: "Pesanan AI",
  receipt_scan: "Nota",
  pos: "POS",
};

const METHOD_LABELS: Record<string, string> = {
  cash: "Tunai",
  transfer: "Transfer",
  qris: "QRIS",
  ewallet: "E-Wallet",
};

function csvEscape(value: string): string {
  // delimiter = titik koma (aman untuk Excel lokal id-ID yang memakai
  // koma sebagai desimal). Field mengandung ; " atau newline di-quote.
  if (/[;"\n\r]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function toNum(value: unknown): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function toText(value: unknown): string {
  return typeof value === "string" ? value : value == null ? "" : String(value);
}

/**
 * Bangun konten CSV (delimiter ';', BOM UTF-8 untuk Excel, baris
 * kesimpulan di akhir). Hanya baris completed yang dimasukkan.
 */
export function buildReportCsv(
  rows: ReadonlyArray<CsvTransactionRow>,
  rangeLabel: string
): string {
  const lines: string[] = [];
  lines.push(csvEscape(`Laporan BIZMATE — ${rangeLabel}`));
  lines.push(CSV_HEADERS.map(csvEscape).join(";"));

  let income = 0;
  let expense = 0;
  let count = 0;

  const sorted = [...rows]
    .filter((r) => r.status !== "draft" && r.status !== "void")
    .sort((a, b) => {
      const ta = new Date(toText(a.transacted_at)).getTime();
      const tb = new Date(toText(b.transacted_at)).getTime();
      return tb - ta; // terbaru di atas
    });

  for (const row of sorted) {
    const type = row.type === "income" ? "Pemasukan" : row.type === "expense" ? "Pengeluaran" : "Lainnya";
    const total = toNum(row.total);
    if (row.type === "income") income += total;
    else if (row.type === "expense") expense += total;
    count += 1;

    const date = new Date(toText(row.transacted_at));
    const dateLabel = Number.isNaN(date.getTime())
      ? ""
      : new Intl.DateTimeFormat("id-ID", {
          timeZone: "Asia/Jakarta",
          day: "2-digit",
          month: "2-digit",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        }).format(date);

    lines.push(
      [
        dateLabel,
        toText(row.title),
        type,
        SOURCE_LABELS[toText(row.source)] ?? toText(row.source),
        METHOD_LABELS[toText(row.payment_method)] ?? toText(row.payment_method),
        String(toNum(row.quantity)),
        String(toNum(row.unit_price)),
        String(total),
        toText(row.notes),
      ]
        .map(csvEscape)
        .join(";")
    );
  }

  lines.push("");
  lines.push(csvEscape(`Jumlah transaksi: ${count}`));
  lines.push(csvEscape(`Total pemasukan: ${Math.round(income)}`));
  lines.push(csvEscape(`Total pengeluaran: ${Math.round(expense)}`));
  lines.push(csvEscape(`Laba/rugi bersih: ${Math.round(income - expense)}`));

  // BOM agar Excel membaca UTF-8 dengan benar
  return "﻿" + lines.join("\r\n") + "\r\n";
}
