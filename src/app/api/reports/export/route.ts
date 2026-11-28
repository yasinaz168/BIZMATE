import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { isoToStartOfDayUTC } from "@/lib/time";
import { isoDayEndUTC, isValidISODay } from "@/lib/transactions/filters";
import { buildReportCsv, REPORT_LIST_COLUMNS } from "@/lib/reports/data";
import { reportRangeLabel, resolveReportRange, parseReportParams } from "@/lib/reports/params";
import { jakartaTodayISO } from "@/lib/time";
import { logDbError } from "@/lib/server-log";

/**
 * GET /api/reports/export?from=YYYY-MM-DD&to=YYYY-MM-DD
 *
 * Export CSV transaksi 'completed' milik bisnis pengguna untuk rentang
 * tanggal kalender Jakarta. Pola keamanan identik dengan halaman laporan:
 * - auth.getUser() → 401;
 * - business_id dari lookup businesses.owner_id = user.id → 409;
 * - RLS tetap lapisan kedua; from/to divalidasi tanggal kalender nyata.
 * - Tanpa rate limit khusus (operasi baca murah); tetap di bawah auth.
 */

/** Batas baris export — di atas ini file tetap dibuat dari data terbaru. */
const EXPORT_MAX_ROWS = 10000;

export async function GET(request: Request) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json(
      { error: "Supabase belum dikonfigurasi." },
      { status: 503 }
    );
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Sesi berakhir. Silakan login ulang." }, { status: 401 });
  }

  // ---------- rentang tanggal (from/to langsung; preset tidak dipakai) ----------
  const url = new URL(request.url);
  const fromRaw = url.searchParams.get("from") ?? "";
  const toRaw = url.searchParams.get("to") ?? "";
  const fromValid = isValidISODay(fromRaw) ? fromRaw : null;
  const toValid = isValidISODay(toRaw) ? toRaw : null;

  let range;
  if (fromValid && toValid) {
    const fromDay = fromValid <= toValid ? fromValid : toValid;
    const toDay = fromValid <= toValid ? toValid : fromValid;
    range = { fromDay, toDay, preset: "custom" as const };
  } else {
    // parameter tidak lengkap/invalid → rentang default (bulan ini)
    range = resolveReportRange(
      parseReportParams({}),
      jakartaTodayISO()
    );
  }

  const { data: business } = await supabase
    .from("businesses")
    .select("id")
    .eq("owner_id", user.id)
    .maybeSingle();
  if (!business) {
    return NextResponse.json({ error: "Profil bisnis belum ada." }, { status: 409 });
  }

  const { data, error } = await supabase
    .from("transactions")
    .select(REPORT_LIST_COLUMNS)
    .eq("business_id", business.id)
    .eq("status", "completed")
    .gte("transacted_at", isoToStartOfDayUTC(range.fromDay))
    .lte("transacted_at", isoDayEndUTC(range.toDay))
    .order("transacted_at", { ascending: false })
    .limit(EXPORT_MAX_ROWS);

  if (error) {
    logDbError(
      { route: "api/reports/export", table: "transactions", op: "select" },
      error
    );
    return NextResponse.json({ error: "Gagal menyiapkan laporan." }, { status: 500 });
  }

  const csv = buildReportCsv(data ?? [], reportRangeLabel(range));
  const filename = `laporan-${range.fromDay}_sd_${range.toDay}.csv`;

  return new NextResponse(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
