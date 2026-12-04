"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { logDbError } from "@/lib/server-log";
import { validateOrderDraft } from "@/lib/orders/validate";
import { buildOrderTransactionPayload } from "@/lib/orders/confirm";

/**
 * =====================================================================
 * SERVER ACTION — Pesanan AI (konfirmasi & batal).
 * =====================================================================
 * Konfirmasi order 'pending' → SATU transaksi income (source 'ai_order').
 *
 * Keamanan & integritas:
 * - auth.getUser() + business_id dari lookup owner_id = user.id.
 * - order diverifikasi .eq("business_id") + .eq("id") — order bisnis lain
 *   tampak "tidak ditemukan" (tidak membocorkan eksistensi).
 * - parsed_items DIBACA ULANG dari DB dan divalidasi ulang
 *   (validateOrderDraft) — data lama tidak dipercaya mentah; total
 *   dihitung ulang, bukan kolom total tersimpan.
 * - Idempotency ganda:
 *   a) request_id transaksi = order.id → unique index transactions
 *      mencegah transaksi kembar; replay mengembalikan transaksi lama.
 *   b) status DIKLAIM pending → confirmed (guard .eq("status","pending"))
 *      SEBELUM transaksi dibuat — konfirmasi kedua & pembatalan yang
 *      datang bersamaan tidak membuat apa pun (race konfirmasi vs batal).
 *   c) confirmed tanpa transaction_id (proses terputus) → konfirmasi
 *      ulang melanjutkan insert idempotent lalu menautkan transaksinya.
 * - Tidak ada service_role; RLS tetap lapisan kedua.
 */

export type OrderActionResult =
  | { status: "confirmed"; transactionId: string; total: number }
  | { status: "already_confirmed"; transactionId: string }
  | { status: "cancelled" }
  | { status: "already_cancelled" }
  | { status: "not_found" }
  | { status: "error"; message: string };

type ServerClient = Awaited<ReturnType<typeof createClient>>;

const NO_SESSION_ERROR = "Sesi berakhir. Silakan login ulang.";
const NO_BUSINESS_ERROR = "Profil bisnis belum ada. Lengkapi data bisnis terlebih dahulu.";
const CONFIRM_ERROR = "Gagal mengonfirmasi pesanan. Silakan coba lagi.";
const CANCEL_ERROR = "Gagal membatalkan pesanan. Silakan coba lagi.";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ORDER_COLUMNS =
  "id, business_id, customer_name, raw_message, parsed_items, total, payment_method, status, transaction_id";

interface OrderRecord {
  id: string;
  business_id: string;
  customer_name: string | null;
  parsed_items: unknown;
  payment_method: string | null;
  status: string;
  transaction_id: string | null;
}

async function resolveBusinessId(
  supabase: ServerClient,
  userId: string
): Promise<{ businessId: string } | { error: string }> {
  const { data: business, error } = await supabase
    .from("businesses")
    .select("id")
    .eq("owner_id", userId)
    .maybeSingle();
  if (error) {
    logDbError(
      { route: "pesanan/actions", table: "businesses", op: "select", step: "lookup bisnis" },
      error
    );
    return { error: "Gagal memuat data bisnis. Silakan coba lagi." };
  }
  if (!business) return { error: NO_BUSINESS_ERROR };
  return { businessId: business.id };
}

/** Ambil order milik bisnis — null bila tidak ada / bukan milik user. */
async function fetchOwnedOrder(
  supabase: ServerClient,
  businessId: string,
  orderId: string
): Promise<OrderRecord | null> {
  const { data, error } = await supabase
    .from("orders")
    .select(ORDER_COLUMNS)
    .eq("business_id", businessId)
    .eq("id", orderId)
    .maybeSingle();
  if (error) {
    logDbError(
      { route: "pesanan/actions", table: "orders", op: "select", step: "muat order" },
      error
    );
    return null;
  }
  return (data as OrderRecord | null) ?? null;
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: unknown }).code === "23505"
  );
}

/**
 * Konfirmasi order → buat transaksi income.
 * Idempotent: order sudah confirmed → kembalikan transaksi lamanya.
 */
export async function confirmOrderAction(orderId: string): Promise<OrderActionResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { status: "error", message: NO_SESSION_ERROR };

  const id = orderId.trim();
  if (!UUID_RE.test(id)) return { status: "not_found" };

  const biz = await resolveBusinessId(supabase, user.id);
  if ("error" in biz) return { status: "error", message: biz.error };

  const order = await fetchOwnedOrder(supabase, biz.businessId, id);
  if (!order) return { status: "not_found" };

  // Sudah confirmed + transaksi tercatat → idempotent: kembalikan transaksinya.
  // Confirmed TANPA transaction_id = proses sebelumnya terputus setelah
  // klaim → lanjutkan (self-heal) tanpa klaim ulang.
  const resuming = order.status === "confirmed" && !order.transaction_id;
  if (order.status === "confirmed" && !resuming) {
    return {
      status: "already_confirmed",
      transactionId: order.transaction_id ?? "",
    };
  }
  if (order.status === "cancelled") {
    return { status: "error", message: "Pesanan ini sudah dibatalkan." };
  }

  // ---------- validasi ULANG draft dari DB (bukan percaya isi lama) ----------
  const validation = validateOrderDraft({
    customer_name: order.customer_name,
    payment_method: order.payment_method,
    items: order.parsed_items,
  });
  if (!validation.valid || !validation.data || validation.data.items.length === 0) {
    logDbError(
      { route: "pesanan/actions", table: "orders", op: "select", step: "draft order tidak valid" },
      null
    );
    return {
      status: "error",
      message: "Isi pesanan tidak lagi valid. Buat pesanan baru dari pesan customer.",
    };
  }
  const draft = validation.data;

  // =====================================================================
  // KLAIM STATUS DULU (race konfirmasi vs batal — audit P1).
  // =====================================================================
  // Dulu transaksi dibuat lebih dulu, baru status diubah. Bila "Batalkan"
  // masuk di sela keduanya, order menjadi 'cancelled' padahal transaksinya
  // sudah tercatat di laporan. Kini status diklaim pending → confirmed
  // dengan guard .eq("status","pending") — UPDATE bersyarat ini atomik di
  // Postgres, dan cancelOrderAction memakai guard yang sama, sehingga
  // hanya SATU yang menang. Transaksi dibuat hanya oleh pemenang klaim.
  // Bila insert transaksi gagal → status dikembalikan ke pending.
  if (!resuming) {
    const { data: claimed, error: claimError } = await supabase
      .from("orders")
      .update({ status: "confirmed" })
      .eq("business_id", biz.businessId)
      .eq("id", order.id)
      .eq("status", "pending")
      .select("id")
      .maybeSingle();

    if (claimError) {
      logDbError(
        { route: "pesanan/actions", table: "orders", op: "update", step: "klaim confirmed" },
        claimError
      );
      return { status: "error", message: CONFIRM_ERROR };
    }

    if (!claimed) {
      // Kalah race: status berubah sejak dibaca — laporkan kondisi akhir
      const fresh = await fetchOwnedOrder(supabase, biz.businessId, order.id);
      if (fresh?.status === "confirmed") {
        return { status: "already_confirmed", transactionId: fresh.transaction_id ?? "" };
      }
      if (fresh?.status === "cancelled") {
        return { status: "error", message: "Pesanan ini sudah dibatalkan." };
      }
      return { status: "error", message: CONFIRM_ERROR };
    }
  }

  // ---------- buat transaksi (request_id = order.id → idempotent) ----------
  const payload = buildOrderTransactionPayload(draft, biz.businessId, order.id);
  const { data: inserted, error: insertError } = await supabase
    .from("transactions")
    .insert(payload)
    .select("id, total")
    .single();

  let transactionId = "";
  let transactionTotal = draft.total;

  if (insertError) {
    if (!isUniqueViolation(insertError)) {
      logDbError(
        { route: "pesanan/actions", table: "transactions", op: "insert", step: "konfirmasi order" },
        insertError
      );
      // Kompensasi: transaksi tidak tercatat → kembalikan klaim agar order
      // bisa dikonfirmasi ulang / dibatalkan. Bila gagal juga, order tetap
      // confirmed tanpa transaction_id dan konfirmasi ulang memulihkannya.
      if (!resuming) await revertClaim(supabase, biz.businessId, order.id);
      return { status: "error", message: CONFIRM_ERROR };
    }
    // Replay: request_id (order.id) sudah dipakai → ambil transaksi lama
    const { data: existing, error: readError } = await supabase
      .from("transactions")
      .select("id, total, source")
      .eq("business_id", biz.businessId)
      .eq("request_id", order.id)
      .maybeSingle();
    if (readError || !existing || existing.source !== "ai_order") {
      logDbError(
        { route: "pesanan/actions", table: "transactions", op: "select", step: "read-back konfirmasi" },
        readError
      );
      return { status: "error", message: CONFIRM_ERROR };
    }
    transactionId = String(existing.id ?? "");
    transactionTotal = Number(existing.total ?? draft.total);
  } else if (inserted) {
    transactionId = String((inserted as Record<string, unknown>).id ?? "");
  }

  if (!transactionId) {
    logDbError(
      { route: "pesanan/actions", table: "transactions", op: "insert", step: "id transaksi hilang" },
      null
    );
    return { status: "error", message: CONFIRM_ERROR };
  }

  // ---------- tautkan transaksi ke order (sudah confirmed) ----------
  const { error: linkError } = await supabase
    .from("orders")
    .update({ transaction_id: transactionId })
    .eq("business_id", biz.businessId)
    .eq("id", order.id)
    .eq("status", "confirmed");

  if (linkError) {
    // Transaksi SUDAH tercatat — jangan laporkan gagal. Order tanpa
    // transaction_id dipulihkan lewat konfirmasi ulang (self-heal).
    logDbError(
      { route: "pesanan/actions", table: "orders", op: "update", step: "tautkan transaksi" },
      linkError
    );
  }

  revalidatePath("/", "layout");
  return { status: "confirmed", transactionId, total: transactionTotal };
}

/** Kembalikan klaim confirmed → pending (hanya bila belum tertaut transaksi). */
async function revertClaim(
  supabase: ServerClient,
  businessId: string,
  orderId: string
): Promise<void> {
  const { error } = await supabase
    .from("orders")
    .update({ status: "pending" })
    .eq("business_id", businessId)
    .eq("id", orderId)
    .eq("status", "confirmed")
    .is("transaction_id", null);
  if (error) {
    logDbError(
      { route: "pesanan/actions", table: "orders", op: "update", step: "kembalikan klaim" },
      error
    );
  }
}

/**
 * Batalkan order pending. Idempotent: sudah cancelled → ok;
 * sudah confirmed → ditolak (transaksi sudah jadi, tidak dibatalkan
 * dari sini — void transaksi adalah alur terpisah).
 */
export async function cancelOrderAction(orderId: string): Promise<OrderActionResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { status: "error", message: NO_SESSION_ERROR };

  const id = orderId.trim();
  if (!UUID_RE.test(id)) return { status: "not_found" };

  const biz = await resolveBusinessId(supabase, user.id);
  if ("error" in biz) return { status: "error", message: biz.error };

  const order = await fetchOwnedOrder(supabase, biz.businessId, id);
  if (!order) return { status: "not_found" };

  if (order.status === "cancelled") return { status: "already_cancelled" };
  if (order.status === "confirmed") {
    return {
      status: "error",
      message: "Pesanan sudah menjadi transaksi dan tidak bisa dibatalkan di sini.",
    };
  }

  const { data: updated, error } = await supabase
    .from("orders")
    .update({ status: "cancelled" })
    .eq("business_id", biz.businessId)
    .eq("id", order.id)
    .eq("status", "pending")
    .select("id")
    .maybeSingle();

  if (error) {
    logDbError(
      { route: "pesanan/actions", table: "orders", op: "update", step: "batalkan order" },
      error
    );
    return { status: "error", message: CANCEL_ERROR };
  }
  if (!updated) {
    const fresh = await fetchOwnedOrder(supabase, biz.businessId, order.id);
    if (fresh?.status === "cancelled") return { status: "already_cancelled" };
    if (fresh?.status === "confirmed") {
      return {
        status: "error",
        message: "Pesanan sudah menjadi transaksi dan tidak bisa dibatalkan di sini.",
      };
    }
    return { status: "error", message: CANCEL_ERROR };
  }

  revalidatePath("/pesanan");
  return { status: "cancelled" };
}
