/**
 * KONTRAK DATA Speech-to-Text.
 *
 * Prinsip: STT menghasilkan teks mentah — validasi & penyimpanan
 * lewat jalur LLM/validasi yang sudah ada.
 */

/** Status pembacaan audio (mirip OcrFieldStatus) */
export type SttFieldStatus = "read" | "needs_review" | "unread";

export interface SttField<T> {
  value: T | null;
  status: SttFieldStatus;
}

export function readField<T>(value: T): SttField<T> {
  return { value, status: "read" };
}

export function unreadField<T>(): SttField<T> {
  return { value: null, status: "unread" };
}

/** Hasil mentah dari provider STT */
export interface SttProviderResult {
  provider: string;
  simulation: boolean;
  /** teks transkrip Bahasa Indonesia (raw) */
  text: string;
  /** keyakinan 0..1; null bila provider tidak memberikannya */
  confidence: number | null;
}

/** Hasil lengkap yang diserahkan ke UI */
export interface SttResult {
  provider: string;
  simulation: boolean;
  text: string;
  warnings: string[];
}

/** Audio yang diterima dari pengguna */
export interface SttAudioInput {
  bytes: ArrayBuffer;
  mimeType: string;
  fileName?: string;
}

/** Kontrak provider STT */
export interface SttProvider {
  readonly name: string;
  readonly simulation: boolean;
  transcribe(audio: SttAudioInput): Promise<SttProviderResult>;
}
