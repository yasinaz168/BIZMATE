/**
 * =====================================================================
 * LINK DETAIL KARTU STATISTIK DASHBOARD
 * =====================================================================
 * Setiap kartu ringkasan di dashboard membuka halaman /transaksi dengan
 * filter yang SAMA dengan cara angkanya dihitung (lib/dashboard-data.ts):
 * kalender Asia/Jakarta, hanya status `completed`. Dengan begitu daftar
 * yang tampil menjelaskan angka di kartu, bukan data lain.
 *
 * Fungsi murni — tanggal "hari ini" diberikan pemanggil agar bisa diuji.
 */

export interface DashboardStatHrefs {
  todaySales: string;
  monthSales: string;
  monthTransactions: string;
  monthExpenses: string;
}

function transactionsHref(params: Record<string, string>): string {
  return `/transaksi?${new URLSearchParams(params).toString()}`;
}

/** @param todayISO "yyyy-MM-dd" kalender Jakarta (jakartaTodayISO()) */
export function dashboardStatHrefs(todayISO: string): DashboardStatHrefs {
  const monthStart = `${todayISO.slice(0, 7)}-01`;
  const month = { from: monthStart, to: todayISO, status: "completed" };
  return {
    todaySales: transactionsHref({
      from: todayISO,
      to: todayISO,
      type: "income",
      status: "completed",
    }),
    monthSales: transactionsHref({ ...month, type: "income" }),
    monthTransactions: transactionsHref(month),
    monthExpenses: transactionsHref({ ...month, type: "expense" }),
  };
}
