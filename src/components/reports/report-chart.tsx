"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatIDR, formatIDRCompact } from "@/lib/format";
import { cn } from "@/lib/utils";

export interface ReportChartProps {
  data: Array<{ label: string; income: number; expense: number }>;
  /** true = bucket harian, false = bulanan (untuk label & keterangan) */
  daily?: boolean;
  className?: string;
}

/**
 * Grafik batang Pemasukan vs Pengeluaran per periode (Recharts).
 * Input = hasil agregasi server dari transaksi nyata — bukan data karangan.
 */
export function ReportChart({ data, daily = true, className }: ReportChartProps) {
  if (data.length === 0) {
    return (
      <div className={cn("flex h-[280px] items-center justify-center text-sm text-muted-foreground", className)}>
        Belum ada data untuk ditampilkan.
      </div>
    );
  }

  return (
    <div className={cn("h-[280px] w-full", className)} role="img" aria-label="Grafik pemasukan dan pengeluaran">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 10, right: 8, left: 0, bottom: 0 }} barGap={2}>
          <CartesianGrid strokeDasharray="4 4" stroke="#DCE5E2" vertical={false} />
          <XAxis
            dataKey="label"
            tickLine={false}
            axisLine={false}
            tick={{ fontSize: 11, fill: "#71817D" }}
            interval="preserveStartEnd"
            minTickGap={24}
          />
          <YAxis
            tickLine={false}
            axisLine={false}
            tick={{ fontSize: 11, fill: "#71817D" }}
            width={48}
            tickFormatter={(v: number) => formatIDRCompact(v)}
          />
          <Tooltip
            cursor={{ fill: "rgba(8,127,115,0.06)" }}
            content={({ active, payload, label }) => {
              if (!active || !payload?.length) return null;
              const income = Number(payload.find((p) => p.dataKey === "income")?.value ?? 0);
              const expense = Number(payload.find((p) => p.dataKey === "expense")?.value ?? 0);
              return (
                <div className="rounded-lg border border-line bg-surface px-3 py-2 shadow-lift">
                  <p className="text-xs font-medium text-muted-foreground">
                    {label}
                    {!daily && " (bulanan)"}
                  </p>
                  <p className="text-sm font-bold text-primary-ink">
                    Pemasukan {formatIDR(income)}
                  </p>
                  <p className="text-sm font-bold text-expense">
                    Pengeluaran {formatIDR(expense)}
                  </p>
                </div>
              );
            }}
          />
          <Legend
            iconType="circle"
            iconSize={8}
            wrapperStyle={{ fontSize: 12 }}
            formatter={(value) => (value === "income" ? "Pemasukan" : "Pengeluaran")}
          />
          <Bar dataKey="income" fill="#087F73" radius={[4, 4, 0, 0]} maxBarSize={28} />
          <Bar dataKey="expense" fill="#C2410C" radius={[4, 4, 0, 0]} maxBarSize={28} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
