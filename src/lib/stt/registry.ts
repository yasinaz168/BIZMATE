import { getSttConfig, isSttConfigured } from "./config";
import { MOCK_STT } from "./mock";
import { WHISPER_STT } from "./whisper";
import type { SttProvider } from "./types";

/** Batas ukuran audio (disamakan di UI) */
export const MAX_STT_AUDIO_BYTES = 25 * 1024 * 1024; // 25MB

/** MIME type yang diizinkan */
export const ALLOWED_STT_MIME_TYPES = ["audio/mpeg", "audio/mp3", "audio/wav", "audio/webm", "audio/ogg", "audio/mp4"];

/**
 * Registry provider STT — fallback ke mock bila API key kosong.
 */
export function registerSttProviders(): SttProvider {
  const cfg = getSttConfig();

  if (cfg.provider === "whisper" && isSttConfigured()) {
    return WHISPER_STT;
  }

  // fallback mock (jujur)
  return MOCK_STT;
}
