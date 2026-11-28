import Link from "next/link";
import { redirect } from "next/navigation";
import {
  ArrowRight,
  CircleAlert,
  Download,
  ReceiptText,
  TrendingDown,
  TrendingUp,
  TriangleAlert,
  Wallet,
} from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { logDbError } from "@/lib/server-log";
import { formatIDR, getPaymentLabel, getTypeLabel } from "@/lib/format";
import { StatCard } from "@/components/dashboard/stat-card";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ReportChart } from "@/components/reports/report-chart";
import { cn } from "@/lib/utils";
import {
  parseReportParams,
  reportRangeLabel,
  resolveReportRange,
  REPORT_PRESET_LABELS,
  REPORT_PRESETS,
  type ReportPreset,
} from "@/lib/reports/params";
import { getReportData, REPORT_MAX_ROWS } from "@/lib/reports/data";
import { sourceBadge } from "@/lib/transactions/view";
import type { TransactionSource } from "@/lib/transactions/filters";

const KNOWN_SOURCES: readonly string[] = [
  "pos",
  "ai_chat",
  "ai_order",
  "receipt_scan",
  "manual",
];

/** Badge sumber transaksi — sumber tak dikenal → null (tampil "—"). */
function reportSourceBadge(source: string) {
  return KNOWN_SOURCES.includes(source)
    ? sourceBadge(source as TransactionSource)
    : null;
}

export const metadata = { title: "Laporan" };

/**
 * =====================================================================
 * LAPORAN (Tahap 6) — rekap bisnis dari tabel transactions nyata.
 * =====================================================================
 * - business_id dari lookup server (owner_id = auth.uid()) — TIDAK PERNAH
 *   dari browser; RLS tetap lapisan kedua.
 * - Hanya transaksi status 'completed' yang dihitung (keputusan R1).
 * - Rentang tanggal = preset atau custom, kalender Asia/Jakarta.
 * - Export CSV lewat /api/reports/export dengan rentang yang SAMA.
 */

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const PAYMENT_LABEL: Record<string, string> = {
  cash: "Tunai",
  transfer: "Transfer",
  qris: "QRIS",
  ewallet: "E-Wallet",
};

function ErrorCard({ retryHref }: { retryHref: string }) {
  return (
    <section
      role="alert"
      className="flex flex-col items-start gap-3 rounded-2xl border border-expense/20 bg-expense/5 px-5 py-4 text-sm text-expense sm:flex-row sm:items-center sm:justify-between"
    >
      <span className="flex items-start gap-2.5">
        <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
        Gagal memuat laporan. Periksa koneksi, lalu coba lagi.
      </span>
      <Link href={retryHref} className={buttonVariants({ variant: "outline", size: "sm" })}>
        Coba lagi
      </Link>
    </section>
  );
}

export default async function LaporanPage({ searchParams }: { searchParams: SearchParams }) {
  const params = parseReportParams(await searchParams);
  const range = resolveReportRange(params);
  const rangeLabel = reportRangeLabel(range);

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: business } = await supabase
    .from("businesses")
    .select("id")
    .eq("owner_id", user.id)
    .maybeSingle();
  if (!business) redirect("/onboarding");

  const { data: report, error } = await getReportData(supabase, business.id, range);

  if (error || !report) {
    logDbError({ route: "laporan/page", table: "transactions", op: "select" }, error);
    return (
      <div className="space-y-6">
        <HeaderSection rangeLabel={rangeLabel} />
        <ErrorCard retryHref={`/laporan?preset=${params.preset}`} />
      </div>
    );
  }

  const { summary } = report;
  const hasData = summary.transactionCount > 0;
  const exportHref = `/api/reports/export?from=${range.fromDay}&to=${range.toDay}`;
  // tautan "lihat semua" ke daftar transaksi dengan rentang yang sama
  const transaksiHref = `/transaksi?from=${range.fromDay}&to=${range.toDay}&status=completed`;

  return (
    <div className="space-y-6">
      <HeaderSection rangeLabel={rangeLabel} />

      {/* ---------- filter rentang ---------- */}
      <form
        action="/laporan"
        method="get"
        aria-label="Filter rentang laporan"
        className="space-y-4 rounded-2xl border border-line bg-surface p-4 shadow-card sm:p-5"
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1.5">
            <Label htmlFor="preset">Periode</Label>
            <Select id="preset" name="preset" defaultValue={params.preset}>
              {REPORT_PRESETS.map((p: ReportPreset) => (
                <option key={p} value={p}>
                  {REPORT_PRESET_LABELS[p]}
                </option>
              ))}
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="from">Dari tanggal (kustom)</Label>
            <Input
              id="from"
              name="from"
              type="date"
              defaultValue={params.fromDay ?? ""}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="to">Sampai tanggal (kustom)</Label>
            <Input id="to" name="to" type="date" defaultValue={params.toDay ?? ""} />
          </div>
          <div className="flex items-end gap-2">
            <Button type="submit" size="sm">
              Terapkan
            </Button>
            <a href={exportHref} className={buttonVariants({ variant: "outline", size: "sm" })}>
              <Download />
              CSV
            </a>
          </div>
        </div>
        <p className="text-xs text-muted-foreground">
          Tanggal kustom hanya dipakai bila periode = &quot;Kustom&quot;. Export CSV
          berisi seluruh transaksi selesai pada rentang yang sama.
        </p>
      </form>

      {report.truncated && (
        <section
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-orange-300/60 bg-orange-50 px-4 py-3 text-sm text-orange-800"
        >
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            Rentang ini memiliki lebih dari {REPORT_MAX_ROWS.toLocaleString("id-ID")}{" "}
            transaksi — laporan dihitung dari {REPORT_MAX_ROWS.toLocaleString("id-ID")}{" "}
            transaksi terbaru saja.
            Persempit rentang tanggal untuk angka yang lengkap.
          </span>
        </section>
      )}

      {!hasData ? (
        <section className="flex flex-col items-center rounded-2xl border border-dashed border-line bg-surface px-6 py-12 text-center shadow-card">
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary">
            <ReceiptText className="h-6 w-6" aria-hidden="true" />
          </span>
          <h3 className="mt-4 text-base font-semibold text-foreground">
            Belum ada transaksi pada periode ini
          </h3>
          <p className="mt-1 max-w-md text-sm text-muted-foreground">
            Coba periode lain, atau catat transaksi dulu lewat Kasir / AI Assistant.
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <Link href="/kasir" className={buttonVariants({ size: "sm" })}>
              Buka Kasir
            </Link>
            <Link href="/assistant" className={buttonVariants({ variant: "outline", size: "sm" })}>
              AI Assistant
            </Link>
          </div>
        </section>
      ) : (
        <>
          {/* ---------- ringkasan ---------- */}
          <section aria-label="Ringkasan laporan" className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <StatCard
              label="Pemasukan"
              value={formatIDR(summary.income)}
              icon={TrendingUp}
              tone="primary"
              hint={`${summary.incomeCount} transaksi`}
            />
            <StatCard
              label="Pengeluaran"
              value={formatIDR(summary.expense)}
              icon={TrendingDown}
              tone="expense"
              hint={`${summary.expenseCount} transaksi`}
            />
            <StatCard
              label="Laba / Rugi Bersih"
              value={formatIDR(summary.net)}
              icon={Wallet}
              tone={summary.net >= 0 ? "primary" : "expense"}
              hint="Pemasukan dikurangi pengeluaran"
            />
            <StatCard
              label="Jumlah Transaksi"
              value={summary.transactionCount.toLocaleString("id-ID")}
              icon={ReceiptText}
              tone="neutral"
              hint="Semua transaksi selesai"
            />
          </section>

          {/* ---------- grafik ---------- */}
          <section className="rounded-2xl border border-line bg-surface p-6 shadow-card">
            <div className="mb-4">
              <h2 className="text-base font-semibold">
                Pemasukan vs Pengeluaran
              </h2>
              <p className="text-xs text-muted-foreground">
                {report.daily ? "Per hari" : "Per bulan"} · {rangeLabel}
              </p>
            </div>
            <ReportChart
              data={report.buckets.map((b) => ({
                label: b.label,
                income: b.income,
                expense: b.expense,
              }))}
              daily={report.daily}
            />
          </section>

          {/* ---------- top produk + metode bayar ---------- */}
          <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="rounded-2xl border border-line bg-surface p-6 shadow-card">
              <h2 className="text-base font-semibold">Produk Terlaris</h2>
              <p className="mb-4 text-xs text-muted-foreground">
                Dari transaksi pemasukan pada periode ini
              </p>
              {report.topProducts.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Belum ada produk terjual pada periode ini.
                </p>
              ) : (
                <ul className="space-y-3">
                  {report.topProducts.map((p, i) => (
                    <li key={p.name} className="flex items-center gap-3">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-bold text-primary-ink">
                        {i + 1}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{p.name}</span>
                        <span className="block text-xs text-muted-foreground">
                          {p.quantity.toLocaleString("id-ID")} terjual · {formatIDR(p.revenue)}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="rounded-2xl border border-line bg-surface p-6 shadow-card">
              <h2 className="text-base font-semibold">Pembayaran Masuk</h2>
              <p className="mb-4 text-xs text-muted-foreground">
                Rincian metode pembayaran pemasukan
              </p>
              {report.paymentBreakdown.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Belum ada pemasukan pada periode ini.
                </p>
              ) : (
                <ul className="space-y-3">
                  {report.paymentBreakdown.map((slice) => {
                    const max = report.paymentBreakdown[0]?.total || 1;
                    const pct = Math.max(4, Math.round((slice.total / max) * 100));
                    return (
                      <li key={slice.method}>
                        <div className="flex items-center justify-between text-sm">
                          <span className="font-medium">
                            {PAYMENT_LABEL[slice.method] ?? slice.method}
                          </span>
                          <span className="tabular-nums text-muted-foreground">
                            {formatIDR(slice.total)}
                          </span>
                        </div>
                        <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-muted">
                          <div
                            className="h-full rounded-full bg-primary"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </section>

          {/* ---------- transaksi terbaru dalam rentang ---------- */}
          <section className="rounded-2xl border border-line bg-surface shadow-card">
            <div className="flex items-center justify-between px-6 pt-5">
              <div>
                <h2 className="text-base font-semibold">Transaksi Terbaru</h2>
                <p className="text-xs text-muted-foreground">
                  15 transaksi terakhir pada periode ini
                </p>
              </div>
              <Link
                href={transaksiHref}
                className="inline-flex items-center gap-1 text-sm font-medium text-primary-ink hover:underline"
              >
                Lihat semua
                <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
            <div className="p-6 pt-4">
              {report.transactions.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Tidak ada transaksi selesai pada periode ini.
                </p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Tanggal</TableHead>
                      <TableHead>Keterangan</TableHead>
                      <TableHead className="hidden md:table-cell">Sumber</TableHead>
                      <TableHead>Jenis</TableHead>
                      <TableHead className="hidden md:table-cell">Metode</TableHead>
                      <TableHead className="text-right">Total</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {report.transactions.map((item) => {
                      const source = reportSourceBadge(item.source);
                      const isIncome = item.type === "income";
                      return (
                        <TableRow key={item.id || item.dateLabel + item.title}>
                          <TableCell className="whitespace-nowrap text-muted-foreground">
                            {item.dateLabel}
                          </TableCell>
                          <TableCell className="max-w-[160px] truncate font-medium sm:max-w-none">
                            {item.title}
                          </TableCell>
                          <TableCell className="hidden md:table-cell">
                            {source ? <Badge variant={source.variant}>{source.label}</Badge> : "—"}
                          </TableCell>
                          <TableCell>
                            <Badge variant={isIncome ? "income" : "expense"}>
                              {getTypeLabel(item.type)}
                            </Badge>
                          </TableCell>
                          <TableCell className="hidden text-muted-foreground md:table-cell">
                            {getPaymentLabel(item.paymentLabel)}
                          </TableCell>
                          <TableCell
                            className={cn(
                              "whitespace-nowrap text-right font-semibold tabular-nums",
                              isIncome ? "text-primary-ink" : "text-expense"
                            )}
                          >
                            {isIncome ? "+" : "−"} {formatIDR(item.total)}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              )}
            </div>
          </section>
        </>
      )}
    </div>
  );
}

function HeaderSection({ rangeLabel }: { rangeLabel: string }) {
  return (
    <section>
      <h2 className="text-xl font-bold tracking-tight sm:text-2xl">Laporan</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Rekap bisnis {rangeLabel} — dihitung dari transaksi selesai yang
        benar-benar tersimpan.
      </p>
    </section>
  );
}
