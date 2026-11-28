import type { SttProvider, SttProviderResult, SttAudioInput } from "./types";

/**
 * Provider SIMULASI Speech-to-Text — deterministik, berlabel jujur.
 * Dipakai bila STT_API_KEY kosong atau provider gagal.
 */

export const MOCK_STT: SttProvider = {
  name: "mock",
  simulation: true,
  async transcribe(audio: SttAudioInput): Promise<SttProviderResult> {
    const size = audio.bytes.byteLength;
    // Simulasi teks Indonesia umum (panjang berdasarkan ukuran file)
    const sampleTexts = [
      "Saya mau catat pengeluaran untuk bahan baku kue hari ini.",
      "Customer Budi minta 2 paket brownies total 60 ribu, bayar transfer.",
      "Catat pemasukan dari penjualan nasi goreng tadi siang.",
      "Tolong buatkan nota pembelian stok tepung 5 kilogram.",
    ];
    const text = sampleTexts[size % sampleTexts.length];
    return {
      provider: "mock",
      simulation: true,
      text,
      confidence: 1,
    };
  },
};
