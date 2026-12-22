import Form from "next/form";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  ArrowDownRight,
  ArrowUpRight,
  Ban,
  CircleAlert,
  Download,
  Lightbulb,
  Minus,
  Percent,
  ReceiptText,
  Tag,
  TrendingDown,
  TrendingUp,
  Wallet,
} from "lucide-react";
import { HighlightBarChart, TrendChart } from "@/components/reports/report-charts";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { formatIDR, getPaymentLabel } from "@/lib/format";
import { getCurrentBusiness, getCurrentUser, getSupabase } from "@/lib/supabase/session";
import {
  buildProfit,
  buildReport,
  combineProductRanking,
  parseReportFilters,
  pctChange,
  previousRange,
  reportQuery,
  REPORT_RANGE_OPTIONS,
  rangeToQueryBounds,
  resolveReportRange,
} from "@/lib/reports";
import {
  fetchPeriodTotals,
  fetchReportItems,
  fetchReportRows,
  fetchVoidCount,
  REPORT_MAX_ROWS,
} from "@/lib/reports-data";
import { cn } from "@/lib/utils";

export const metadata = { title: "Laporan" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const SOURCE_LABELS: Record<string, string> = {
  pos: "Kasir (POS)",
  ai_chat: "AI Chat",
  ai_order: "Pesanan AI",
  receipt_scan: "Foto Nota",
  manual: "Input Manual",
};

/** Lencana perubahan vs periode sebelumnya. `inverse` = naik itu buruk (pengeluaran). */
function Delta({ pct, inverse = false }: { pct: number | null; inverse?: boolean }) {
  if (pct === null) {
    return <span className="text-[11px] text-muted-foreground">Belum ada pembanding</span>;
  }
  if (pct === 0) {
    return (
      <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-muted-foreground">
        <Minus className="h-3 w-3" /> sama seperti sebelumnya
      </span>
    );
  }
  const up = pct > 0;
  const good = inverse ? !up : up;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 text-[11px] font-semibold",
        good ? "text-primary-ink" : "text-expense"
      )}
    >
      <Icon className="h-3 w-3" />
      {Math.abs(pct)}% vs periode lalu
    </span>
  );
}

function Kpi({
  label,
  value,
  icon: Icon,
  tone = "primary",
  children,
}: {
  label: string;
  value: string;
  icon: typeof Wallet;
  tone?: "primary" | "expense" | "neutral";
  children?: React.ReactNode;
}) {
  return (
    <div className="rounded-2xl border border-line bg-surface p-5 shadow-card">
      <div className="flex items-start justify-between gap-3">
        <p className="text-[13px] font-medium text-muted-foreground">{label}</p>
        <span
          className={cn(
            "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg",
            tone === "primary" && "bg-primary/10 text-primary",
            tone === "expense" && "bg-expense/10 text-expense",
            tone === "neutral" && "bg-muted text-muted-foreground"
          )}
        >
          <Icon className="h-[18px] w-[18px]" strokeWidth={2.2} />
        </span>
      </div>
      <p className="mt-2 text-xl font-bold tabular-nums tracking-tight sm:text-2xl">{value}</p>
      <div className="mt-1 min-h-4">{children}</div>
    </div>
  );
}

function Panel({
  title,
  subtitle,
  children,
  className,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("rounded-2xl border border-line bg-surface p-5 shadow-card sm:p-6", className)}>
      <h2 className="text-base font-semibold">{title}</h2>
      {subtitle && <p className="mb-4 text-xs text-muted-foreground">{subtitle}</p>}
      {!subtitle && <div className="mb-4" />}
      {children}
    </section>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-xl bg-muted/50 px-4 py-8 text-center text-sm text-muted-foreground">{children}</p>;
}

function ShareBars({
  rows,
  total,
}: {
  rows: Array<{ key: string; label: string; total: number; count: number }>;
  total: number;
}) {
  return (
    <ul className="space-y-3.5">
      {rows.map((r) => {
        const pct = total > 0 ? Math.round((r.total / total) * 100) : 0;
        return (
          <li key={r.key}>
            <div className="flex items-center justify-between gap-3 text-sm">
              <span className="font-medium">
                {r.label} <span className="text-xs font-normal text-muted-foreground">· {r.count} transaksi</span>
              </span>
              <span className="tabular-nums text-muted-foreground">
                {formatIDR(r.total)} · {pct}%
              </span>
            </div>
            <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-muted">
              <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * LAPORAN — semua angka dari transaksi 'completed' di database (RLS aktif),
 * kalender WIB. Dibandingkan dengan periode sebelumnya yang sama panjang.
 */
export default async function LaporanPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const range = resolveReportRange(one(params.range), one(params.from), one(params.to));
  const filters = parseReportFilters(params);
  const hasFilters = Boolean(filters.payment || filters.source);
  const prev = previousRange(range);

  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const business = await getCurrentBusiness();
  if (!business) redirect("/onboarding");
  const supabase = await getSupabase();

  const bounds = rangeToQueryBounds(range);
  const prevBounds = rangeToQueryBounds(prev);

  // Semua query independen → paralel
  const [current, itemsRes, prevTotals, voidCount] = await Promise.all([
    fetchReportRows(supabase, business.id, bounds, filters),
    fetchReportItems(supabase, business.id, bounds),
    fetchPeriodTotals(supabase, business.id, prevBounds, filters),
    fetchVoidCount(supabase, business.id, bounds),
  ]);

  const rows = current.rows;
  const report = buildReport(rows, range);

  // Hanya item milik transaksi 'completed' pada periode ini (void/draft tersisih)
  const completedIds = new Set(rows.map((r) => r.id).filter((id): id is string => Boolean(id)));
  itemsRes.items = itemsRes.items.filter((i) => completedIds.has(i.transaction_id));
  const txIdsWithItems = new Set(itemsRes.items.map((i) => i.transaction_id));
  const discountByTx = new Map<string, number>();
  for (const r of rows) {
    if (r.id && txIdsWithItems.has(r.id) && Number(r.discount) > 0) {
      discountByTx.set(r.id, Number(r.discount));
    }
  }
  const profit = buildProfit(itemsRes.items, discountByTx);
  const products = combineProductRanking(profit.products, rows, txIdsWithItems);

  const incomeDelta = pctChange(report.income, prevTotals.income);
  const expenseDelta = pctChange(report.expense, prevTotals.expense);
  const netDelta = pctChange(report.profit, prevTotals.income - prevTotals.expense);
  const countDelta = pctChange(report.transactionCount, prevTotals.count);

  const truncated = rows.length >= REPORT_MAX_ROWS;
  const hasData = report.transactionCount > 0;

  // Insight otomatis (rule-based, dari angka di atas)
  const insights: string[] = [];
  if (hasData) {
    if (incomeDelta !== null) {
      insights.push(
        incomeDelta >= 0
          ? `Pemasukan naik ${incomeDelta}% dibanding periode sebelumnya.`
          : `Pemasukan turun ${Math.abs(incomeDelta)}% dibanding periode sebelumnya — cek hari/jam yang sepi.`
      );
    }
    if (report.bestWeekday) insights.push(`Hari paling ramai: ${report.bestWeekday}.`);
    if (report.peakHour) insights.push(`Jam tersibuk sekitar pukul ${report.peakHour} WIB — pastikan stok & kasir siap.`);
    if (report.expense > report.income) {
      insights.push("Pengeluaran lebih besar dari pemasukan pada periode ini.");
    }
    if (profit.marginPct !== null && profit.coveragePct >= 50) {
      insights.push(`Margin laba kotor sekitar ${profit.marginPct}% (dari produk yang modalnya sudah diisi).`);
    }
    if (voidCount > 0) insights.push(`${voidCount} transaksi dibatalkan pada periode ini.`);
  }

  return (
    <div className="space-y-6">
      {/* ---------- header ---------- */}
      <section className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-xl font-bold tracking-tight sm:text-2xl">Laporan</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {range.label} · {range.fromDay} s.d. {range.toDay} (WIB)
          </p>
        </div>
        <Link
          href={`/laporan/export?${reportQuery(range, filters)}`}
          prefetch={false}
          className={buttonVariants({ variant: "outline", size: "sm" })}
        >
          <Download />
          Export CSV
        </Link>
      </section>

      {/* ---------- filter ---------- */}
      <section
        aria-label="Filter laporan"
        className="space-y-4 rounded-2xl border border-line bg-surface p-4 shadow-card sm:p-5"
      >
        <nav aria-label="Rentang cepat" className="flex flex-wrap gap-2">
          {REPORT_RANGE_OPTIONS.map((opt) => (
            <Link
              key={opt.key}
              href={`/laporan?${reportQuery(range, filters, { range: opt.key })}`}
              aria-current={opt.key === range.key ? "page" : undefined}
              className={cn(
                "rounded-full border px-4 py-1.5 text-sm font-medium transition-colors",
                opt.key === range.key
                  ? "border-primary bg-primary text-white"
                  : "border-line bg-surface text-muted-foreground hover:bg-muted"
              )}
            >
              {opt.label}
            </Link>
          ))}
        </nav>

        <Form action="/laporan" className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          <div className="space-y-1.5">
            <Label htmlFor="f-from">Dari tanggal</Label>
            <Input id="f-from" name="from" type="date" defaultValue={range.key === "custom" ? range.fromDay : ""} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="f-to">Sampai tanggal</Label>
            <Input id="f-to" name="to" type="date" defaultValue={range.key === "custom" ? range.toDay : ""} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="f-payment">Metode bayar</Label>
            <Select id="f-payment" name="payment" defaultValue={filters.payment ?? ""}>
              <option value="">Semua metode</option>
              <option value="cash">Tunai</option>
              <option value="transfer">Transfer</option>
              <option value="qris">QRIS</option>
              <option value="ewallet">E-Wallet</option>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="f-source">Sumber</Label>
            <Select id="f-source" name="source" defaultValue={filters.source ?? ""}>
              <option value="">Semua sumber</option>
              <option value="pos">Kasir (POS)</option>
              <option value="ai_chat">AI Chat</option>
              <option value="ai_order">Pesanan AI</option>
              <option value="receipt_scan">Foto Nota</option>
              <option value="manual">Input Manual</option>
            </Select>
          </div>
          <div className="col-span-2 flex items-end gap-2 lg:col-span-1">
            <Button type="submit" size="sm" className="flex-1 lg:flex-none">
              Terapkan
            </Button>
            {(hasFilters || range.key === "custom") && (
              <Link href="/laporan" className={buttonVariants({ variant: "outline", size: "sm" })}>
                Reset
              </Link>
            )}
          </div>
        </Form>
        <p className="text-xs text-muted-foreground">
          Isi tanggal untuk rentang kustom (menggantikan pilihan cepat). Filter metode &amp; sumber memengaruhi
          semua angka di bawah.
        </p>
      </section>

      {hasFilters && (
        <p className="rounded-xl bg-primary/5 px-4 py-2.5 text-xs text-primary-ink">
          Filter aktif:{" "}
          {[
            filters.payment && `metode ${getPaymentLabel(filters.payment)}`,
            filters.source && `sumber ${SOURCE_LABELS[filters.source]}`,
          ]
            .filter(Boolean)
            .join(" · ")}
          . Pengeluaran ikut tersaring bila dicatat dengan metode/sumber yang sama.
        </p>
      )}

      {current.failed && (
        <section
          role="alert"
          className="flex items-start gap-2.5 rounded-2xl border border-expense/20 bg-expense/5 px-5 py-4 text-sm text-expense"
        >
          <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
          Gagal memuat laporan. Muat ulang halaman, lalu coba lagi.
        </section>
      )}

      {truncated && (
        <p className="rounded-xl bg-muted/60 px-4 py-3 text-xs text-muted-foreground">
          Rentang ini memuat lebih dari {REPORT_MAX_ROWS.toLocaleString("id-ID")} transaksi — laporan dihitung
          dari {REPORT_MAX_ROWS.toLocaleString("id-ID")} transaksi terbaru. Pilih rentang lebih pendek untuk
          angka lengkap.
        </p>
      )}

      {/* ---------- KPI utama ---------- */}
      <section aria-label="Ringkasan laporan" className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Kpi label="Pemasukan" value={formatIDR(report.income)} icon={TrendingUp}>
          <Delta pct={incomeDelta} />
        </Kpi>
        <Kpi label="Pengeluaran" value={formatIDR(report.expense)} icon={TrendingDown} tone="expense">
          <Delta pct={expenseDelta} inverse />
        </Kpi>
        <Kpi label="Selisih (pemasukan − pengeluaran)" value={formatIDR(report.profit)} icon={Wallet} tone="neutral">
          <Delta pct={netDelta} />
        </Kpi>
        <Kpi
          label="Jumlah Transaksi"
          value={report.transactionCount.toLocaleString("id-ID")}
          icon={ReceiptText}
          tone="neutral"
        >
          <Delta pct={countDelta} />
        </Kpi>
      </section>

      {/* ---------- KPI sekunder ---------- */}
      <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Kpi label="Rata-rata per Penjualan" value={formatIDR(report.averageIncome)} icon={Tag} tone="neutral" />
        <Kpi label="Total Diskon Diberikan" value={formatIDR(report.discountTotal)} icon={Percent} tone="neutral">
          {!current.hasDiscountColumn && (
            <span className="text-[11px] text-muted-foreground">Aktif setelah migration 00010</span>
          )}
        </Kpi>
        <Kpi
          label="Estimasi Laba Kotor"
          value={profit.grossProfit === null ? "—" : formatIDR(profit.grossProfit)}
          icon={TrendingUp}
        >
          <span className="text-[11px] text-muted-foreground">
            {profit.grossProfit === null
              ? itemsRes.hasCostColumn
                ? "Isi harga modal produk"
                : "Aktif setelah migration 00010"
              : `Margin ${profit.marginPct ?? 0}% · modal terisi ${profit.coveragePct}%`}
          </span>
        </Kpi>
        <Kpi label="Transaksi Dibatalkan" value={voidCount.toLocaleString("id-ID")} icon={Ban} tone="neutral">
          <span className="text-[11px] text-muted-foreground">Tidak dihitung di laporan</span>
        </Kpi>
      </section>

      {/* ---------- insight otomatis ---------- */}
      {insights.length > 0 && (
        <section className="rounded-2xl border border-primary/25 bg-primary/5 p-5">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-primary-ink">
            <Lightbulb className="h-4 w-4" /> Sorotan periode ini
          </h2>
          <ul className="mt-2 space-y-1.5 text-sm text-foreground">
            {insights.map((t) => (
              <li key={t} className="flex gap-2">
                <span aria-hidden="true">•</span>
                <span>{t}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* ---------- tren ---------- */}
      <Panel title="Tren Harian" subtitle="Pemasukan dibandingkan pengeluaran per hari">
        {hasData ? <TrendChart data={report.daily} /> : <Empty>Belum ada transaksi pada rentang ini.</Empty>}
      </Panel>

      {/* ---------- pola waktu ---------- */}
      <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Panel
          title="Pemasukan per Hari dalam Seminggu"
          subtitle={report.bestWeekday ? `Paling ramai: ${report.bestWeekday}` : "Pola hari ramai"}
        >
          {hasData ? (
            <HighlightBarChart data={report.byWeekday} xKey="label" label="Pemasukan per hari dalam seminggu" />
          ) : (
            <Empty>Belum ada data.</Empty>
          )}
        </Panel>
        <Panel
          title="Jam Tersibuk"
          subtitle={report.peakHour ? `Puncak penjualan sekitar ${report.peakHour} WIB` : "Pola jam ramai"}
        >
          {hasData ? (
            <HighlightBarChart
              data={report.byHour.filter((h) => h.hour >= 5 && h.hour <= 23)}
              xKey="label"
              label="Pemasukan per jam"
            />
          ) : (
            <Empty>Belum ada data.</Empty>
          )}
        </Panel>
      </section>

      {/* ---------- produk & pengeluaran ---------- */}
      <section className="grid grid-cols-1 gap-6 lg:grid-cols-5">
        <Panel
          title="Performa Produk"
          subtitle="Urut berdasarkan pendapatan · laba dari modal yang tercatat"
          className="lg:col-span-3"
        >
          {products.length === 0 ? (
            <Empty>Belum ada produk terjual pada rentang ini.</Empty>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-line text-left text-xs text-muted-foreground">
                    <th className="pb-2 pr-2 font-medium">#</th>
                    <th className="pb-2 pr-2 font-medium">Produk</th>
                    <th className="pb-2 pr-2 text-right font-medium">Terjual</th>
                    <th className="pb-2 pr-2 text-right font-medium">Pendapatan</th>
                    <th className="pb-2 text-right font-medium">Laba kotor</th>
                  </tr>
                </thead>
                <tbody>
                  {products.map((p, i) => (
                    <tr key={p.name} className="border-b border-line/60 last:border-0">
                      <td className="py-2.5 pr-2 text-muted-foreground">{i + 1}</td>
                      <td className="max-w-[180px] truncate py-2.5 pr-2 font-medium">{p.name}</td>
                      <td className="py-2.5 pr-2 text-right tabular-nums">
                        {p.sold.toLocaleString("id-ID", { maximumFractionDigits: 2 })}
                      </td>
                      <td className="py-2.5 pr-2 text-right tabular-nums">{formatIDR(p.revenue)}</td>
                      <td
                        className={cn(
                          "py-2.5 text-right tabular-nums",
                          p.profit === null ? "text-muted-foreground" : p.profit < 0 ? "text-expense" : "text-primary-ink"
                        )}
                      >
                        {p.profit === null ? "—" : formatIDR(p.profit)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {profit.coveragePct < 100 && itemsRes.items.length > 0 && (
                <p className="mt-3 text-xs text-muted-foreground">
                  “—” = harga modal produk belum diisi. Lengkapi di menu Produk agar laba kotor akurat.
                </p>
              )}
            </div>
          )}
        </Panel>

        <Panel title="Pengeluaran Terbesar" subtitle="Dikelompokkan per keterangan" className="lg:col-span-2">
          {report.topExpenses.length === 0 ? (
            <Empty>Belum ada pengeluaran tercatat.</Empty>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full table-fixed text-sm">
                <colgroup>
                  <col className="w-7" />
                  <col />
                  <col className="w-[104px]" />
                  <col className="w-11" />
                </colgroup>
                <thead>
                  <tr className="border-b border-line text-left text-xs text-muted-foreground">
                    <th className="pb-2 font-medium">#</th>
                    <th className="pb-2 font-medium">Keterangan</th>
                    <th className="pb-2 text-right font-medium">Total</th>
                    <th className="pb-2 text-right font-medium">%</th>
                  </tr>
                </thead>
                <tbody>
                  {report.topExpenses.map((e, i) => {
                    const pct = report.expense > 0 ? Math.round((e.total / report.expense) * 100) : 0;
                    return (
                      <tr key={e.title} className="border-b border-line/60 align-top last:border-0">
                        <td className="py-3 text-xs text-muted-foreground">{i + 1}</td>
                        <td className="py-3 pr-3">
                          <p className="line-clamp-2 break-words font-medium leading-snug" title={e.title}>
                            {e.title}
                          </p>
                          <p className="mt-0.5 text-xs text-muted-foreground">{e.count}× transaksi</p>
                          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted">
                            <div className="h-full rounded-full bg-expense/80" style={{ width: `${pct}%` }} />
                          </div>
                        </td>
                        <td className="py-3 text-right font-semibold tabular-nums">{formatIDR(e.total)}</td>
                        <td className="py-3 text-right tabular-nums text-muted-foreground">{pct}%</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      </section>

      {/* ---------- metode bayar & sumber ---------- */}
      <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Panel title="Metode Pembayaran" subtitle="Dari transaksi pemasukan">
          {report.paymentBreakdown.length === 0 ? (
            <Empty>Belum ada pemasukan pada rentang ini.</Empty>
          ) : (
            <ShareBars
              total={report.income}
              rows={report.paymentBreakdown.map((p) => ({
                key: p.method,
                label: getPaymentLabel(p.method),
                total: p.total,
                count: p.count,
              }))}
            />
          )}
        </Panel>
        <Panel title="Sumber Pencatatan" subtitle="Dari mana pemasukan dicatat">
          {report.sourceBreakdown.length === 0 ? (
            <Empty>Belum ada pemasukan pada rentang ini.</Empty>
          ) : (
            <ShareBars
              total={report.income}
              rows={report.sourceBreakdown.map((s) => ({
                key: s.source,
                label: SOURCE_LABELS[s.source] ?? s.source,
                total: s.total,
                count: s.count,
              }))}
            />
          )}
        </Panel>
      </section>
    </div>
  );
}
