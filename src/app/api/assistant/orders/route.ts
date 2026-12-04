import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { runOrderParser } from "@/lib/ai/order-llm";
import { validateOrderDraft } from "@/lib/orders/validate";
import { normalizeAiRequestId } from "@/lib/ai/save-idempotency";
import { checkRateLimit, rateLimitMessage } from "@/lib/rate-limit";
import { logDbError, logAppError } from "@/lib/server-log";
import { formatIDR } from "@/lib/format";

/**
 * POST /api/assistant/orders
 *
 * AI Order Intelligence — tahap 1: pesan customer → DRAFT order.
 *
 * Alur:
 * 1. Auth + validasi message (1–2000) & request_id (UUID dari klien).
 * 2. Rate limit scope "order" (10/menit + 200/hari per user).
 * 3. business_id dari lookup server — TIDAK PERNAH dari browser.
 * 4. runOrderParser → LLM atau Mode Simulasi (berlabel jujur).
 * 5. validateOrderDraft → total dihitung ULANG di server.
 * 6. INSERT orders status 'pending' + request_id (idempotency:
 *    unique partial index orders_business_request_uidx, migration 00008).
 *    request_id sama → kembalikan order LAMA (replay), tanpa baris baru.
 *
 * PENTING: route ini TIDAK membuat transaksi. Konversi order →
 * transaksi hanya lewat server action konfirmasi di /pesanan.
 */

const MAX_MESSAGE_LENGTH = 2000;

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: unknown }).code === "23505"
  );
}

/** Bentuk order yang dikembalikan ke klien (tanpa field internal). */
function orderView(row: Record<string, unknown>) {
  return {
    id: String(row.id ?? ""),
    customer_name: typeof row.customer_name === "string" ? row.customer_name : null,
    raw_message: typeof row.raw_message === "string" ? row.raw_message : "",
    parsed_items: row.parsed_items ?? [],
    total: Number(row.total ?? 0),
    payment_method: typeof row.payment_method === "string" ? row.payment_method : null,
    status: String(row.status ?? "pending"),
    transaction_id: typeof row.transaction_id === "string" ? row.transaction_id : null,
    created_at: String(row.created_at ?? ""),
  };
}

export async function POST(request: Request) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json(
      { error: "Supabase belum dikonfigurasi. Isi .env.local terlebih dahulu." },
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

  const body = (await request.json().catch(() => null)) as {
    message?: unknown;
    request_id?: unknown;
  } | null;

  const message = typeof body?.message === "string" ? body.message.trim() : "";
  if (message.length === 0 || message.length > MAX_MESSAGE_LENGTH) {
    return NextResponse.json(
      { error: `Pesan order wajib diisi (maksimal ${MAX_MESSAGE_LENGTH} karakter).` },
      { status: 400 }
    );
  }

  const requestId = normalizeAiRequestId(body?.request_id);
  if (!requestId.ok) {
    return NextResponse.json(
      { error: requestId.error ?? "request_id wajib diisi." },
      { status: 400 }
    );
  }

  // ---------- rate limit SEBELUM lookup bisnis & panggilan LLM ----------
  const rate = await checkRateLimit("order", user.id);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: rateLimitMessage(rate, "Terlalu banyak permintaan. Coba lagi dalam beberapa saat.") },
      {
        status: 429,
        headers: { "Retry-After": String(rate.retryAfterSeconds) },
      }
    );
  }

  const { data: business } = await supabase
    .from("businesses")
    .select("id, name")
    .eq("owner_id", user.id)
    .maybeSingle();
  if (!business) {
    return NextResponse.json({ error: "Profil bisnis belum ada." }, { status: 409 });
  }

  // ---------- parse (LLM atau simulasi) + validasi ulang di server ----------
  let result;
  try {
    result = await runOrderParser(message, business.name);
  } catch (error) {
    logAppError("api/assistant/orders: parse pesan", error);
    return NextResponse.json(
      { error: "Maaf, terjadi kesalahan saat membaca pesan. Silakan coba lagi." },
      { status: 500 }
    );
  }

  const validation = validateOrderDraft({
    customer_name: result.parsed.customer_name,
    payment_method: result.parsed.payment_method,
    items: result.parsed.items,
  });

  // Bukan order / klarifikasi → kembalikan reply saja (tanpa simpan)
  if (!validation.valid || !validation.data || validation.data.items.length === 0) {
    return NextResponse.json({
      ok: true,
      order: null,
      reply: validation.valid
        ? result.parsed.reply
        : `Hasil bacaan belum bisa dipakai: ${validation.errors.join(" ")}`,
      aiStatus: result.status,
      ...(result.reason ? { aiStatusReason: result.reason } : {}),
      simulationMode: result.simulationMode,
    });
  }

  const draft = validation.data;

  // ---------- simpan order pending (idempotent per request_id) ----------
  const { data: inserted, error } = await supabase
    .from("orders")
    .insert({
      business_id: business.id,
      customer_name: draft.customer_name,
      raw_message: message,
      parsed_items: draft.items,
      total: draft.total, // dihitung server, bukan dari parser
      payment_method: draft.payment_method,
      status: "pending",
      request_id: requestId.value,
    })
    .select("id, customer_name, raw_message, parsed_items, total, payment_method, status, transaction_id, created_at")
    .single();

  if (error) {
    if (!isUniqueViolation(error)) {
      logDbError(
        { route: "api/assistant/orders", table: "orders", op: "insert" },
        error
      );
      return NextResponse.json({ error: "Gagal menyimpan order." }, { status: 500 });
    }
    // request_id sama → replay: kembalikan order lama (append-only)
    const { data: existing, error: readError } = await supabase
      .from("orders")
      .select("id, customer_name, raw_message, parsed_items, total, payment_method, status, transaction_id, created_at")
      .eq("business_id", business.id)
      .eq("request_id", requestId.value)
      .maybeSingle();
    if (readError || !existing) {
      logDbError(
        { route: "api/assistant/orders", table: "orders", op: "select", step: "read-back idempotency" },
        readError
      );
      return NextResponse.json(
        { error: "Gagal memverifikasi percobaan sebelumnya. Silakan coba lagi." },
        { status: 500 }
      );
    }
    return NextResponse.json({
      ok: true,
      order: orderView(existing as Record<string, unknown>),
      replay: true,
      reply: "Order ini sudah pernah dibuat sebelumnya — tidak dibuat ulang.",
      aiStatus: result.status,
      simulationMode: result.simulationMode,
    });
  }

  if (!inserted) {
    return NextResponse.json({ error: "Gagal menyimpan order." }, { status: 500 });
  }

  return NextResponse.json({
    ok: true,
    order: orderView(inserted as Record<string, unknown>),
    replay: false,
    reply:
      result.parsed.reply ||
      `Order tersimpan: ${draft.items.length} item, total ${formatIDR(draft.total)}.`,
    aiStatus: result.status,
    ...(result.reason ? { aiStatusReason: result.reason } : {}),
    simulationMode: result.simulationMode,
  });
}
