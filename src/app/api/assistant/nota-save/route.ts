import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { validateTransaction } from "@/lib/ai/validate";
import {
  isSameAiPayload,
  normalizeAiRequestId,
  rowToAiPayload,
  validatedToAiPayload,
  type AiPayloadComparable,
} from "@/lib/ai/save-idempotency";
import { checkRateLimit } from "@/lib/rate-limit";
import { logDbError } from "@/lib/server-log";
import { formatIDR } from "@/lib/format";

/**
 * POST /api/assistant/nota-save
 *
 * Satu-satunya pintu menulis transaksi dari hasil OCR nota.
 * Pola identik /api/assistant/save, bedanya source='receipt_scan'.
 * - Validasi ULANG di server; total dihitung server.
 * - request_id (UUID dari klien) = kunci idempotency (unique partial
 *   index business_id+request_id, migration 00005).
 * - Replay hanya untuk sesama source 'receipt_scan'; payload beda → 409.
 */

const READBACK_COLUMNS =
  "id, source, type, title, quantity, unit_price, total, transacted_at, payment_method, notes";

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: unknown }).code === "23505"
  );
}

type ReplayVerdict =
  | { kind: "replay"; transactionId: string }
  | { kind: "mismatch" }
  | { kind: "missing" }
  | { kind: "verify_error" };

async function verifyExisting(
  supabase: Awaited<ReturnType<typeof createClient>>,
  businessId: string,
  requestId: string,
  incoming: AiPayloadComparable
): Promise<ReplayVerdict> {
  const { data: existing, error: readError } = await supabase
    .from("transactions")
    .select(READBACK_COLUMNS)
    .eq("business_id", businessId)
    .eq("request_id", requestId)
    .maybeSingle();

  if (readError) {
    logDbError(
      { route: "api/assistant/nota-save", table: "transactions", op: "select", step: "read-back idempotency" },
      readError
    );
    return { kind: "verify_error" };
  }
  if (!existing) return { kind: "missing" };

  const oldRow = existing as Record<string, unknown>;
  if (oldRow.source !== "receipt_scan") return { kind: "mismatch" };
  if (!isSameAiPayload(rowToAiPayload(oldRow), incoming)) {
    return { kind: "mismatch" };
  }
  return { kind: "replay", transactionId: String(oldRow.id ?? "") };
}

function replayResponse(transactionId: string) {
  return NextResponse.json({
    ok: true,
    transactionId,
    replay: true,
    summary: "Transaksi ini sudah pernah diproses sebelumnya dan tidak dibuat ulang.",
  });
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
    transaction?: unknown;
    request_id?: unknown;
  } | null;

  const requestId = normalizeAiRequestId(body?.request_id);
  if (!requestId.ok) {
    return NextResponse.json({ error: requestId.error ?? "request_id wajib diisi." }, { status: 400 });
  }

  const validation = validateTransaction(body?.transaction);
  if (!validation.valid || !validation.data) {
    return NextResponse.json(
      { error: "Data transaksi belum valid. Periksa kembali form-nya.", errors: validation.errors },
      { status: 400 }
    );
  }
  const tx = validation.data;
  const incoming = validatedToAiPayload(tx);

  const { data: business } = await supabase
    .from("businesses")
    .select("id")
    .eq("owner_id", user.id)
    .maybeSingle();
  if (!business) {
    return NextResponse.json({ error: "Profil bisnis belum ada." }, { status: 409 });
  }
  const businessId = business.id as string;

  const rate = await checkRateLimit("save", user.id);
  if (!rate.allowed) {
    const verdict = await verifyExisting(supabase, businessId, requestId.value, incoming);
    if (verdict.kind === "replay") return replayResponse(verdict.transactionId);
    if (verdict.kind === "mismatch") {
      return NextResponse.json(
        { error: "Permintaan ini sudah pernah diproses dengan data yang berbeda. Periksa kembali draf transaksi." },
        { status: 409 }
      );
    }
    if (verdict.kind === "verify_error") {
      return NextResponse.json({ error: "Gagal memverifikasi percobaan sebelumnya. Silakan coba lagi." }, { status: 500 });
    }
    return NextResponse.json(
      { error: "Terlalu banyak permintaan. Coba lagi dalam beberapa saat." },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } }
    );
  }

  const { data: inserted, error } = await supabase
    .from("transactions")
    .insert({
      business_id: businessId,
      type: tx.type,
      title: tx.title,
      quantity: tx.quantity,
      unit_price: tx.unit_price,
      total: tx.total,
      transacted_at: tx.transacted_at_iso,
      payment_method: tx.payment_method ?? "cash",
      source: "receipt_scan",
      status: "completed",
      notes: tx.notes || null,
      request_id: requestId.value,
    })
    .select("id")
    .single();

  if (error) {
    if (!isUniqueViolation(error)) {
      logDbError(
        { route: "api/assistant/nota-save", table: "transactions", op: "insert", step: "simpan nota" },
        error
      );
      return NextResponse.json({ error: "Gagal menyimpan transaksi ke database." }, { status: 500 });
    }
    const verdict = await verifyExisting(supabase, businessId, requestId.value, incoming);
    if (verdict.kind === "replay") return replayResponse(verdict.transactionId);
    if (verdict.kind === "mismatch") {
      return NextResponse.json(
        { error: "Permintaan ini sudah pernah diproses dengan data yang berbeda. Periksa kembali draf transaksi." },
        { status: 409 }
      );
    }
    return NextResponse.json({ error: "Gagal memverifikasi percobaan sebelumnya. Silakan coba lagi." }, { status: 500 });
  }

  if (!inserted) {
    return NextResponse.json({ error: "Gagal menyimpan transaksi ke database." }, { status: 500 });
  }

  revalidatePath("/", "layout");
  revalidatePath("/transaksi");

  return NextResponse.json({
    ok: true,
    transactionId: String((inserted as Record<string, unknown>).id ?? ""),
    replay: false,
    summary: `${tx.type === "income" ? "Pemasukan" : "Pengeluaran"} ${tx.title} ${formatIDR(tx.total)} tersimpan.`,
  });
}
