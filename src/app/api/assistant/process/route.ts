import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { checkRateLimit } from "@/lib/rate-limit";
import { logAppError } from "@/lib/server-log";

/**
 * POST /api/assistant/process — Unified AI Processing Layer.
 *
 * Entrypoint tunggal untuk semua input AI:
 * - `type: "text"` → percakapan LLM (delegasi ke /api/assistant/chat)
 * - `type: "image"` → OCR nota (delegasi ke /api/assistant/nota)
 * - `type: "audio"` → Speech-to-Text (delegasi ke /api/assistant/stt)
 *
 * Alur:
 * 1. Auth + rate limit (scope "assistant").
 * 2. Validasi type & content.
 * 3. Delegasi ke endpoint yang sesuai (fetch internal).
 * 4. Response yang seragam: `{ type, provider, simulation, result, warnings[] }`.
 *
 * Keuntungan: satu rate limit, satu monitoring, lebih mudah debug.
 */

type ProcessRequest = {
  type: "text" | "image" | "audio";
  content?: string | FormData;
  conversationId?: string;
  requestId?: string;
};

export async function POST(request: Request) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json(
      { error: "Supabase belum dikonfigurasi." },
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

  // ---------- rate limit (scope: assistant) ----------
  const rateLimitDecision = await checkRateLimit("assistant", user.id);
  if (!rateLimitDecision.allowed) {
    return NextResponse.json(
      { error: "Terlalu banyak permintaan AI. Tunggu sebentar." },
      { status: 429 }
    );
  }

  // ---------- validasi body ----------
  const body = (await request.json().catch(() => null)) as ProcessRequest | null;
  if (!body || !body.type) {
    return NextResponse.json({ error: "Type wajib diisi (text/image/audio)." }, { status: 400 });
  }

  const { type, content, conversationId, requestId } = body;

  // ---------- delegasi berdasarkan type ----------
  try {
    let delegateUrl: string;
    let delegateBody: Record<string, unknown> | FormData;
    let method = "POST";

    if (type === "text") {
      delegateUrl = "/api/assistant/chat";
      delegateBody = { message: content, conversationId };
    } else if (type === "image") {
      delegateUrl = "/api/assistant/nota";
      delegateBody = content as FormData;
    } else if (type === "audio") {
      delegateUrl = "/api/assistant/stt";
      delegateBody = content as FormData;
    } else {
      return NextResponse.json({ error: "Type tidak valid." }, { status: 400 });
    }

    // Delegasi internal (localhost)
    const baseUrl = request.headers.get("host") || "localhost:3000";
    const proto = request.headers.get("x-forwarded-proto") || "http";
    const delegateUrlFull = `${proto}://${baseUrl}${delegateUrl}`;

    const response = await fetch(delegateUrlFull, {
      method,
      headers: {
        cookie: request.headers.get("cookie") || "",
        ...(method === "POST" && !(delegateBody instanceof FormData)
          ? { "Content-Type": "application/json" }
          : {}),
      },
      body: delegateBody instanceof FormData ? delegateBody : JSON.stringify(delegateBody),
    });

    const result = await response.json();

    // Response seragam
    return NextResponse.json({
      type,
      provider: result.provider || "unknown",
      simulation: result.simulation || false,
      result,
      warnings: result.warnings || [],
    });
  } catch (error) {
    logAppError("api/assistant/process", error);
    return NextResponse.json(
      { error: "Gagal memproses permintaan AI. Coba lagi." },
      { status: 500 }
    );
  }
}
