"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatIDR, formatIDRCompact } from "@/lib/format";

const GREEN = "#087F73";
const RED = "#C8473F";
const GRID = "#DCE5E2";
const TICK = { fontSize: 11, fill: "#71817D" };

function MoneyTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: Array<{ name?: string; value?: number | string; color?: string }>;
  label?: string | number;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-line bg-surface px-3 py-2 shadow-lift">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      {payload.map((p) => (
        <p key={p.name} className="text-sm font-bold text-foreground">
          <span
            className="mr-1.5 inline-block h-2 w-2 rounded-full align-middle"
            style={{ background: p.color }}
          />
          {p.name}: {formatIDR(Number(p.value))}
        </p>
      ))}
    </div>
  );
}

/**
 * Tren harian: pemasukan vs pengeluaran.
 * Batang berkelompok (bukan kurva) — data UMKM sering "bolong" beberapa hari,
 * dan kurva halus membuat bukit palsu di hari tanpa transaksi.
 */
export function TrendChart({
  data,
}: {
  data: Array<{ day: string; value: number; expense: number }>;
}) {
  // Banyak hari → label sumbu-X dijarangkan agar tidak bertabrakan
  const tickEvery = data.length <= 10 ? 0 : Math.ceil(data.length / 8) - 1;
  return (
    <div className="h-[300px] w-full" role="img" aria-label="Grafik pemasukan dan pengeluaran harian">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={data}
          margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
          barGap={2}
          barCategoryGap="22%"
        >
          <CartesianGrid strokeDasharray="3 3" stroke={GRID} vertical={false} />
          <XAxis
            dataKey="day"
            tickLine={false}
            axisLine={{ stroke: GRID }}
            tick={TICK}
            interval={tickEvery}
            tickMargin={8}
          />
          <YAxis
            tickLine={false}
            axisLine={false}
            tick={TICK}
            width={52}
            tickCount={5}
            tickFormatter={(v: number) => formatIDRCompact(v)}
          />
          <Tooltip cursor={{ fill: "rgba(8,127,115,0.06)" }} content={<MoneyTooltip />} />
          <Legend
            verticalAlign="top"
            align="right"
            iconType="circle"
            iconSize={8}
            wrapperStyle={{ fontSize: 12, paddingBottom: 8 }}
          />
          <Bar dataKey="value" name="Pemasukan" fill={GREEN} radius={[4, 4, 0, 0]} maxBarSize={18} />
          <Bar dataKey="expense" name="Pengeluaran" fill={RED} radius={[4, 4, 0, 0]} maxBarSize={18} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Batang generik; batang tertinggi diberi warna lebih pekat */
export function HighlightBarChart({
  data,
  xKey,
  label,
  height = 220,
}: {
  data: Array<Record<string, string | number>>;
  xKey: string;
  label: string;
  height?: number;
}) {
  const max = Math.max(0, ...data.map((d) => Number(d.income)));
  return (
    <div style={{ height }} className="w-full" role="img" aria-label={label}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 10, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="4 4" stroke={GRID} vertical={false} />
          <XAxis dataKey={xKey} tickLine={false} axisLine={{ stroke: GRID }} tick={TICK} interval={data.length > 12 ? 1 : 0} tickMargin={8} />
          <YAxis tickLine={false} axisLine={false} tick={TICK} width={52} tickCount={5} tickFormatter={(v: number) => formatIDRCompact(v)} />
          <Tooltip cursor={{ fill: "rgba(8,127,115,0.06)" }} content={<MoneyTooltip />} />
          <Bar dataKey="income" name="Pemasukan" radius={[5, 5, 0, 0]} maxBarSize={32}>
            {data.map((d, i) => (
              <Cell key={i} fill={max > 0 && Number(d.income) === max ? GREEN : "#8CC9C1"} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
