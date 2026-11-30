import { NextResponse } from "next/server";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { getCurrentBusiness, getCurrentUser, getSupabase } from "@/lib/supabase/session";
import {
  parseReportFilters,
  rangeToQueryBounds,
  resolveReportRange,
  transactionsToCsv,
  type ReportRow,
} from "@/lib/reports";
import { logDbError } from "@/lib/server-log";

/**
 * GET /laporan/export?range=30d — unduh transaksi pada rentang laporan (CSV).
 * Hanya transaksi 'completed' milik bisnis pengguna (RLS aktif).
 * Sel yang diawali = + - @ dinetralkan agar aman dibuka di Excel/Sheets.
 */
export const runtime = "nodejs";

const MAX_ROWS = 20000;

export async function GET(request: Request) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json({ error: "Supabase belum dikonfigurasi." }, { status: 503 });
  }

  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Sesi berakhir. Silakan login ulang." }, { status: 401 });
  }
  const business = await getCurrentBusiness();
  if (!business) {
    return NextResponse.json({ error: "Profil bisnis belum ada." }, { status: 409 });
  }

  const sp = new URL(request.url).searchParams;
  const range = resolveReportRange(sp.get("range"), sp.get("from"), sp.get("to"));
  const filters = parseReportFilters(Object.fromEntries(sp.entries()));
  const bounds = rangeToQueryBounds(range);
  const supabase = await getSupabase();

  let query = supabase
    .from("transactions")
    .select("type, title, quantity, total, transacted_at, payment_method, status")
    .eq("business_id", business.id)
    .eq("status", "completed")
    .gte("transacted_at", bounds.gte)
    .lt("transacted_at", bounds.lt);
  if (filters.payment) query = query.eq("payment_method", filters.payment);
  if (filters.source) query = query.eq("source", filters.source);
  const { data, error } = await query
    .order("transacted_at", { ascending: true })
    .limit(MAX_ROWS);

  if (error) {
    logDbError({ route: "laporan/export", table: "transactions", op: "select" }, error);
    return NextResponse.json({ error: "Gagal membuat file laporan." }, { status: 500 });
  }

  // BOM agar Excel membaca UTF-8 dengan benar
  const body = "﻿" + transactionsToCsv((data ?? []) as ReportRow[]);
  return new NextResponse(body, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="laporan-bizmate-${range.fromDay}_${range.toDay}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
