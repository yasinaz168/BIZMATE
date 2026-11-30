import { jakartaTodayISO, jakartaDaysAgoN } from "@/lib/time";

/**
 * Cek apakah LLM API tersedia. Jika tidak → Mode Simulasi.
 * Key dibaca dari environment variables (server-side).
 */
export function isLLMConfigured(): boolean {
  return Boolean(process.env.LLM_API_KEY);
}

export function getLLMConfig() {
  const baseUrl = (process.env.LLM_API_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, "");
  // Default model mengikuti penyedia: "gpt-4o-mini" TIDAK ada di Groq
  // (→ 404 model_not_found) — bila LLM_MODEL kosong & base URL Groq, pakai
  // model chat yang tersedia di Groq.
  const defaultModel = /groq\.com/i.test(baseUrl) ? "openai/gpt-oss-120b" : "gpt-4o-mini";
  return {
    apiKey: process.env.LLM_API_KEY ?? "",
    baseUrl,
    model: process.env.LLM_MODEL || defaultModel,
  };
}
