import { redirect } from "next/navigation";
import { ClipboardList } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { logDbError } from "@/lib/server-log";
import { isLLMConfigured } from "@/lib/ai/config";
import { toOrderView, type OrderView } from "@/lib/orders/view";
import { OrderCapture } from "./order-capture";
import { OrderList } from "./order-list";

export const metadata = { title: "Pesanan" };

/**
 * =====================================================================
 * PESANAN — AI Order Intelligence.
 * =====================================================================
 * Alur: tempel pesan customer → AI menyusun DRAFT order (status
 * 'pending') → pengguna menekan Konfirmasi → transaksi income
 * (source 'ai_order'). Batalkan hanya untuk order pending.
 *
 * Keamanan: business_id dari lookup server; orders diverifikasi RLS;
 * konversi ke transaksi divalidasi ulang di server action.
 */

const ORDER_COLUMNS =
  "id, customer_name, raw_message, parsed_items, total, payment_method, status, transaction_id, created_at";
const ORDER_LIST_LIMIT = 50;

export default async function PesananPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: business } = await supabase
    .from("businesses")
    .select("id, name")
    .eq("owner_id", user.id)
    .maybeSingle();
  if (!business) redirect("/onboarding");

  const { data: orderRows, error } = await supabase
    .from("orders")
    .select(ORDER_COLUMNS)
    .eq("business_id", business.id)
    .order("created_at", { ascending: false })
    .limit(ORDER_LIST_LIMIT);

  let orders: OrderView[] = [];
  let loadError = false;
  if (error) {
    logDbError({ route: "pesanan/page", table: "orders", op: "select" }, error);
    loadError = true;
  } else {
    orders = (orderRows ?? []).map((row) =>
      toOrderView(row as Record<string, unknown>)
    );
  }

  const pendingCount = orders.filter((o) => o.status === "pending").length;

  return (
    <div className="space-y-6">
      <section>
        <h2 className="text-xl font-bold tracking-tight sm:text-2xl">Pesanan Customer</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Tempel pesan order (mis. dari WhatsApp) — AI menyusun draf, kamu
          konfirmasi sebelum menjadi transaksi.
        </p>
      </section>

      <OrderCapture
        businessName={business.name}
        initialAiStatus={isLLMConfigured() ? "unknown" : "simulation"}
      />

      {loadError ? (
        <section
          role="alert"
          className="rounded-2xl border border-expense/20 bg-expense/5 px-5 py-4 text-sm text-expense"
        >
          Gagal memuat daftar pesanan. Muat ulang halaman untuk mencoba lagi.
        </section>
      ) : orders.length === 0 ? (
        <section className="flex flex-col items-center rounded-2xl border border-dashed border-line bg-surface px-6 py-12 text-center shadow-card">
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary">
            <ClipboardList className="h-6 w-6" aria-hidden="true" />
          </span>
          <h3 className="mt-4 text-base font-semibold text-foreground">
            Belum ada pesanan
          </h3>
          <p className="mt-1 max-w-md text-sm text-muted-foreground">
            Tempel pesan customer di atas untuk membuat draf pesanan pertama.
          </p>
        </section>
      ) : (
        <section aria-label="Daftar pesanan" className="space-y-4">
          {pendingCount > 0 && (
            <p className="text-sm text-muted-foreground">
              {pendingCount} pesanan menunggu konfirmasi.
            </p>
          )}
          <OrderList orders={orders} />
        </section>
      )}
    </div>
  );
}
