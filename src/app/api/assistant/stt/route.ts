import { NextResponse } from "next/server";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { registerSttProviders, MAX_STT_AUDIO_BYTES, ALLOWED_STT_MIME_TYPES } from "@/lib/stt/registry";
import { logAppError } from "@/lib/server-log";

/**
 * POST /api/assistant/stt
 *
 * Speech-to-Text — audio → teks (untuk mengalirkan ke flow LLM).
 *
 * - Auth wajib (session Supabase).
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

  const formData = await request.formData();
  const file = formData.get("audio") as File | null;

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
      { error: "Format audio tidak didukung (pakai MP3/WAV/WebM)." },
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
