import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { checkRateLimit, rateLimitMessage } from "@/lib/rate-limit";
import { registerSttProviders, MAX_STT_AUDIO_BYTES, ALLOWED_STT_MIME_TYPES } from "@/lib/stt/registry";
import { logAppError } from "@/lib/server-log";

/**
 * POST /api/assistant/stt
 *
 * Speech-to-Text — audio → teks (untuk mengalirkan ke flow LLM).
 *
 * =====================================================================
 * KEAMANAN (audit P1): middleware TIDAK menjaga /api, jadi route ini
 * wajib memeriksa sesi sendiri. Tanpa itu siapa pun di internet bisa
 * mengunggah audio dan menghabiskan kuota provider STT berbayar.
 * Urutan: auth.getUser() → rate limit "stt" → BARU parse body (agar
 * request tak sah tidak sempat membaca upload besar ke memori).
 * =====================================================================
 *
 * - Auth wajib (session Supabase) → 401.
 * - Rate limit scope "stt" per user → 429 + Retry-After.
 * - Body: multipart `audio` (file).
 * - Validasi: ukuran ≤25MB, MIME di ALLOWED.
 * - Provider: Whisper (bila `STT_API_KEY` ada) atau mock.
 * - Response: `{ provider, simulation, text, warnings[] }`.
 */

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

  const rate = await checkRateLimit("stt", user.id);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: rateLimitMessage(rate, "Terlalu banyak permintaan. Coba lagi dalam beberapa saat.") },
      {
        status: 429,
        headers: { "Retry-After": String(rate.retryAfterSeconds) },
      }
    );
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: "Format unggahan tidak valid." }, { status: 400 });
  }
  const entry = formData.get("audio");
  const file = entry instanceof File ? entry : null;

  if (!file) {
    return NextResponse.json({ error: "File audio wajib diisi." }, { status: 400 });
  }

  if (file.size > MAX_STT_AUDIO_BYTES) {
    return NextResponse.json(
      { error: "Audio terlalu besar (maks 25MB)." },
      { status: 400 }
    );
  }

  if (!ALLOWED_STT_MIME_TYPES.includes(file.type)) {
    return NextResponse.json(
      { error: "Format audio tidak didukung (pakai MP3/WAV/WebM/M4A)." },
      { status: 400 }
    );
  }

  const bytes = await file.arrayBuffer();

  try {
    const provider = registerSttProviders();
    const result = await provider.transcribe({
      bytes,
      mimeType: file.type,
      fileName: file.name,
    });

    const warnings: string[] = [];
    if (result.simulation) {
      warnings.push("[SIMULASI] Mode simulasi (tidak transkrip sungguhan).");
    }

    return NextResponse.json({
      provider: result.provider,
      simulation: result.simulation,
      text: result.text,
      warnings,
    });
  } catch (error) {
    logAppError("api/assistant/stt", error);
    return NextResponse.json(
      { error: "Gagal transkrip audio. Coba lagi." },
      { status: 500 }
    );
  }
}
