import { getSttConfig } from "./config";
import { logLlmEvent } from "@/lib/server-log";
import type { SttProvider, SttProviderResult, SttAudioInput } from "./types";

/**
 * Provider OpenAI Whisper (Speech-to-Text).
 *
 * Menggunakan LLM_API_KEY yang sama dengan LLM chat (satu kunci,
 * hemat biaya). Endpoint `/audio/transcriptions` Whisper v2.
 */

const MAX_FILE_BYTES = 25 * 1024 * 1024; // 25MB (batas Whisper)

export const WHISPER_STT: SttProvider = {
  name: "whisper",
  simulation: false,
  async transcribe(audio: SttAudioInput): Promise<SttProviderResult> {
    if (audio.bytes.byteLength > MAX_FILE_BYTES) {
      throw new Error("Audio terlalu besar (maks 25MB).");
    }

    const config = getSttConfig();
    const formData = new FormData();
    formData.append("file", new Blob([audio.bytes], { type: audio.mimeType }), audio.fileName || "audio");
    formData.append("model", config.model);
    formData.append("language", "id"); // Bahasa Indonesia

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 60_000); // 60 detik

    try {
      const baseUrl = config.baseUrl || "https://api.openai.com/v1";
      const response = await fetch(`${baseUrl}/audio/transcriptions`, {
        method: "POST",
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
        },
        body: formData,
      });

      clearTimeout(timeout);

      if (!response.ok) {
        const reason = response.status >= 500 ? "http_5xx" : "http_4xx";
        logLlmEvent({ reason, statusCode: response.status });
        throw new Error(`Whisper API gagal: ${response.status}`);
      }

      const payload = await response.json() as { text?: string };
      const text = payload.text ?? "";

      logLlmEvent({ reason: "ok" });
      return {
        provider: "whisper",
        simulation: false,
        text,
        confidence: null, // Whisper v2 tidak mengembalikan confidence
      };
    } catch (error) {
      clearTimeout(timeout);
      const name = (error as { name?: unknown })?.name;
      const reason = name === "AbortError" ? "timeout" : "network_error";
      logLlmEvent({ reason });
      throw error;
    }
  },
};
