/**
 * Konfigurasi Speech-to-Text dari environment variables (server-only).
 *
 * Pola mengikuti src/lib/ai/config.ts & src/lib/ocr/config.ts:
 * - STT_PROVIDER default "mock" → MODE SIMULASI (berlabel jujur).
 * - API key dipakai di server — tidak pernah ke browser/log.
 *
 * Variabel:
 * - STT_PROVIDER         "mock" (default) | "whisper"
 * - STT_API_KEY          API key (opsional; bila kosong = mock)
 * - STT_API_BASE_URL     endpoint opsional (default OpenAI)
 * - STT_MODEL            model Whisper (default "whisper-1")
 */

export interface SttConfig {
  apiKey: string;
  provider: string;
  baseUrl: string;
  model: string;
}

export class SttConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SttConfigError";
  }
}

export function isSttConfigured(): boolean {
  return Boolean(process.env.STT_API_KEY);
}

export function getSttConfig(): SttConfig {
  return {
    apiKey: process.env.STT_API_KEY ?? "",
    provider: process.env.STT_PROVIDER || "mock",
    baseUrl: (process.env.STT_API_BASE_URL || "").replace(/\/$/, ""),
    model: process.env.STT_MODEL || "whisper-1",
  };
}
