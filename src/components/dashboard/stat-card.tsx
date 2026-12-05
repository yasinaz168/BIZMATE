import Link from "next/link";
import { ChevronRight, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

interface StatCardProps {
  label: string;
  value: string;
  hint?: string;
  icon: LucideIcon;
  /** Aksen warna ikon */
  tone?: "primary" | "neutral" | "expense";
  /** Bila diisi, seluruh kartu menjadi link ke halaman detail angka ini */
  href?: string;
}

/** Kartu statistik ringkas untuk dashboard. */
export function StatCard({ label, value, hint, icon: Icon, tone = "primary", href }: StatCardProps) {
  const body = (
    <>
      <div className="flex items-start justify-between gap-3">
        <p className="text-[13px] font-medium text-muted-foreground">{label}</p>
        <span
          className={cn(
            "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg",
            tone === "primary" && "bg-primary/10 text-primary",
            tone === "neutral" && "bg-muted text-muted-foreground",
            tone === "expense" && "bg-expense/10 text-expense"
          )}
        >
          <Icon className="h-[18px] w-[18px]" strokeWidth={2.2} />
        </span>
      </div>
      <p className="mt-2 text-xl font-bold tabular-nums tracking-tight sm:text-2xl">{value}</p>
      {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
      {href && (
        <span className="mt-2 inline-flex items-center gap-0.5 text-xs font-medium text-primary-ink">
          Lihat detail
          <ChevronRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
        </span>
      )}
    </>
  );

  const base = "rounded-2xl border border-line bg-surface p-5 shadow-card transition-shadow hover:shadow-lift";

  if (href) {
    return (
      <Link
        href={href}
        aria-label={`${label}: ${value} — lihat detail`}
        className={cn(
          base,
          "group block transition-all hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        )}
      >
        {body}
      </Link>
    );
  }

  return <div className={base}>{body}</div>;
}
