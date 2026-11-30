import Link from "next/link";
import { redirect } from "next/navigation";
import { MessageCircle } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { formatIDR, getPaymentLabel } from "@/lib/format";
import { logDbError } from "@/lib/server-log";
import { getCurrentBusiness, getCurrentUser, getSupabase } from "@/lib/supabase/session";
import { detailDateParts, isValidUUID, toSafeNumber } from "@/lib/transactions/detail";
import { PrintButton } from "./print-actions";

export const metadata = { title: "Struk" };
export const dynamic = "force-dynamic";

/**
 * STRUK DIGITAL — dapat dicetak (printer thermal/PDF lewat dialog cetak
 * browser) atau dibagikan lewat WhatsApp. Hanya pemilik bisnis yang
 * membuka struk transaksinya (business_id dari lookup server + RLS).
 */
type PageParams = Promise<{ id: string }>;

export default async function StrukPage({ params }: { params: PageParams }) {
  const { id } = await params;

  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const business = await getCurrentBusiness();
  if (!business) redirect("/onboarding");

  if (!isValidUUID(id)) return <NotFound />;

  const supabase = await getSupabase();
  const baseColumns = "id, title, total, transacted_at, payment_method, status, notes, type";
  let { data: tx, error } = (await supabase
    .from("transactions")
    .select(`${baseColumns}, discount`)
    .eq("business_id", business.id)
    .eq("id", id)
    .maybeSingle()) as { data: Record<string, unknown> | null; error: unknown };

  if (error) {
    // Kolom discount belum ada (migration 00010 belum dijalankan) → baca tanpa diskon
    const retry = await supabase
      .from("transactions")
      .select(baseColumns)
      .eq("business_id", business.id)
      .eq("id", id)
      .maybeSingle();
    tx = retry.data as Record<string, unknown> | null;
    error = retry.error;
    if (error) {
      logDbError({ route: "struk/[id]", table: "transactions", op: "select" }, error);
    }
  }
  if (!tx) return <NotFound />;

  const { data: itemRows } = await supabase
    .from("transaction_items")
    .select("id, product_name, quantity, unit_price, total")
    .eq("business_id", business.id)
    .eq("transaction_id", id)
    .order("created_at", { ascending: true });

  const items = (itemRows ?? []).map((r) => ({
    id: String(r.id),
    name: String(r.product_name ?? "-"),
    qty: toSafeNumber(r.quantity),
    price: toSafeNumber(r.unit_price),
    subtotal: toSafeNumber(r.total),
  }));

  const total = toSafeNumber(tx.total);
  const discount = toSafeNumber(tx.discount);
  const subtotal = total + discount;
  const { dateLabel, timeLabel } = detailDateParts(String(tx.transacted_at));
  const receiptNo = `#${id.slice(0, 8).toUpperCase()}`;
  const isVoid = tx.status === "void";

  // Teks WhatsApp (tanpa data pribadi pelanggan — hanya isi struk)
  const waLines = [
    `*${business.name}*`,
    `Struk ${receiptNo} · ${dateLabel} ${timeLabel}`,
    "",
    ...(items.length > 0
      ? items.map((i) => `${i.name} x${i.qty} = ${formatIDR(i.subtotal)}`)
      : [String(tx.title)]),
    ...(discount > 0 ? ["", `Diskon: -${formatIDR(discount)}`] : [""]),
    `*Total: ${formatIDR(total)}* (${getPaymentLabel(String(tx.payment_method))})`,
    "",
    "Terima kasih 🙏",
  ];
  const waHref = `https://wa.me/?text=${encodeURIComponent(waLines.join("\n"))}`;

  return (
    <main className="mx-auto min-h-screen max-w-[420px] px-4 py-6 print:max-w-none print:p-0">
      <div className="mb-4 flex flex-wrap gap-2 print:hidden">
        <PrintButton />
        <a
          href={waHref}
          target="_blank"
          rel="noopener noreferrer"
          className={buttonVariants({ variant: "outline" })}
        >
          <MessageCircle />
          Bagikan WhatsApp
        </a>
        <Link href="/kasir" className={buttonVariants({ variant: "ghost" })}>
          Kembali ke Kasir
        </Link>
      </div>

      <article className="rounded-2xl border border-line bg-surface p-5 font-mono text-[13px] shadow-card print:rounded-none print:border-0 print:p-0 print:shadow-none">
        <header className="text-center">
          <h1 className="text-base font-bold">{business.name}</h1>
          {business.phone && <p className="text-xs text-muted-foreground">Telp. {business.phone}</p>}
          <p className="mt-1 text-xs text-muted-foreground">
            {dateLabel} · {timeLabel} WIB
          </p>
          <p className="text-xs text-muted-foreground">No. {receiptNo}</p>
          {isVoid && (
            <p className="mt-2 rounded border border-expense px-2 py-1 text-xs font-bold text-expense">
              TRANSAKSI DIBATALKAN
            </p>
          )}
        </header>

        <hr className="my-3 border-dashed border-line" />

        {items.length > 0 ? (
          <ul className="space-y-2">
            {items.map((i) => (
              <li key={i.id}>
                <p className="font-semibold">{i.name}</p>
                <p className="flex justify-between text-muted-foreground">
                  <span>
                    {i.qty} × {formatIDR(i.price)}
                  </span>
                  <span className="text-foreground">{formatIDR(i.subtotal)}</span>
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="flex justify-between">
            <span>{String(tx.title)}</span>
            <span>{formatIDR(subtotal)}</span>
          </p>
        )}

        <hr className="my-3 border-dashed border-line" />

        <dl className="space-y-1">
          {discount > 0 && (
            <>
              <div className="flex justify-between">
                <dt>Subtotal</dt>
                <dd>{formatIDR(subtotal)}</dd>
              </div>
              <div className="flex justify-between">
                <dt>Diskon</dt>
                <dd>− {formatIDR(discount)}</dd>
              </div>
            </>
          )}
          <div className="flex justify-between text-sm font-bold">
            <dt>TOTAL</dt>
            <dd>{formatIDR(total)}</dd>
          </div>
          <div className="flex justify-between text-muted-foreground">
            <dt>Pembayaran</dt>
            <dd>{getPaymentLabel(String(tx.payment_method))}</dd>
          </div>
        </dl>

        {typeof tx.notes === "string" && tx.notes !== "" && (
          <p className="mt-3 whitespace-pre-line text-xs text-muted-foreground">Catatan: {String(tx.notes)}</p>
        )}

        <p className="mt-4 text-center text-xs text-muted-foreground">Terima kasih sudah berbelanja!</p>
      </article>
    </main>
  );
}

function NotFound() {
  return (
    <main className="mx-auto max-w-md px-4 py-16 text-center">
      <h1 className="text-lg font-semibold">Struk tidak ditemukan</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Transaksi mungkin telah dihapus, atau bukan milik bisnismu.
      </p>
      <Link href="/transaksi" className={buttonVariants({ variant: "outline", className: "mt-4" })}>
        Ke daftar transaksi
      </Link>
    </main>
  );
}
