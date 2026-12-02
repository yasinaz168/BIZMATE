import { formatIDR } from "@/lib/format";
import type { ValidatedTransaction } from "./types";

/**
 * Teks balasan DETERMINISTIK — dibuat server agar jelas, akurat, dan tidak
 * bergantung pada kalimat LLM yang kadang menyesatkan (mis. "sudah tercatat"
 * padahal baru preview) atau berulang.
 */

const PAYMENT_LABEL: Record<string, string> = {
  cash: "Tunai",
  transfer: "Transfer",
  qris: "QRIS",
  ewallet: "E-Wallet",
};

/** "30 Nov 2026" dari "YYYY-MM-DD" */
function dayLabel(isoDay: string | null): string {
  if (!isoDay) return "hari ini";
  const d = new Date(`${isoDay}T12:00:00+07:00`);
  if (Number.isNaN(d.getTime())) return isoDay;
  return new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(d);
}

/**
 * Ringkasan preview transaksi. Tegas bahwa transaksi BELUM tersimpan —
 * pengguna harus menekan Simpan setelah memeriksa.
 */
export function buildPreviewReply(tx: ValidatedTransaction, llmReply: string): string {
  const kind = tx.type === "income" ? "Pemasukan" : "Pengeluaran";
  const qtyText = Number.isInteger(tx.quantity) ? String(tx.quantity) : String(tx.quantity).replace(".", ",");
  // Intl memakai spasi tak-putus ("Rp 18.000") — ditulis rapat ("Rp18.000")
  const rp = (n: number): string => formatIDR(n).replace(/\s/g, "");
  const calc =
    tx.quantity === 1 ? rp(tx.total) : `${qtyText} × ${rp(tx.unit_price)} = ${rp(tx.total)}`;
  const pay = tx.payment_method ? PAYMENT_LABEL[tx.payment_method] ?? tx.payment_method : "metode bayar belum dipilih";

  const parts = [`${kind}: ${tx.title} — ${calc} · ${pay} · ${dayLabel(tx.transacted_at)}.`];
  if (/katalog/i.test(llmReply)) parts.push("Harga diambil dari katalog produk.");
  parts.push("Periksa dulu, lalu tekan Simpan untuk mencatatnya (belum tersimpan).");
  return parts.join(" ");
}

/** Pesan jelas saat provider AI gagal — spesifik per penyebab, bukan kalimat generik berulang. */
export function providerErrorReply(
  reason: string | undefined,
  httpStatus?: number,
  providerCode?: string
): string {
  // Kesalahan konfigurasi server — beri petunjuk yang bisa langsung ditindak
  if (providerCode === "model_not_found" || providerCode === "model_decommissioned" || httpStatus === 404) {
    return "Model AI yang diatur di server tidak tersedia untuk akun API ini. Periksa nilai LLM_MODEL di pengaturan server (mis. Vercel → Environment Variables), lalu deploy ulang.";
  }
  if (providerCode === "invalid_api_key" || httpStatus === 401 || httpStatus === 403) {
    return "API key AI ditolak oleh penyedia. Periksa LLM_API_KEY di pengaturan server (mis. Vercel → Environment Variables), lalu deploy ulang.";
  }
  if (httpStatus === 429) {
    return "Layanan AI sedang melewati batas kuota pemakaian. Tunggu sekitar 1 menit, lalu kirim ulang pesanmu — pesan ini tidak tersimpan sebagai transaksi.";
  }
  switch (reason) {
    case "timeout":
      return "AI terlalu lama merespons. Coba kirim ulang pesanmu sebentar lagi.";
    case "network_error":
    case "http_5xx":
      return "AI sedang tidak dapat dihubungi. Coba lagi dalam beberapa saat.";
    case "parse_error":
      return "AI memberi jawaban yang tidak bisa kubaca. Coba tulis ulang pertanyaanmu dengan lebih singkat.";
    default:
      return "AI tidak dapat memproses permintaan ini sekarang. Coba lagi; jika terus berulang, periksa pengaturan API di server.";
  }
}

/** Pesan Mode Simulasi untuk pertanyaan data (butuh AI aktif) */
export const SIMULATION_DATA_QUESTION_REPLY =
  "Mode Simulasi hanya bisa mencatat transaksi dari kalimat sederhana. Untuk pertanyaan tentang omzet, stok, atau laporan, aktifkan AI (isi LLM_API_KEY) — atau lihat langsung di menu Laporan dan Produk.";

/** Apakah pesan terlihat seperti PERTANYAAN tentang data bisnis (bukan sapaan/mencatat transaksi)? */
export function looksLikeDataQuestion(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;

  // Pertanyaan tentang kemampuan bot ("kamu bisa apa?", "siapa kamu?") bukan query data DB
  if (/\b(kamu\s+(siapa|bisa\s+apa)|bisa\s+bantu\s+apa|cara\s+pakai)\b/i.test(trimmed)) {
    return false;
  }

  // Kata kunci metrik/laporan bisnis yang jelas mengarah ke data
  if (
    /\b(omzet|untung|laba|rugi|stok|laporan|terlaris|tren|bandingkan|riwayat|kondisi|rekap|ringkasan)\b/i.test(
      trimmed
    )
  ) {
    return true;
  }

  // Kata tanya yang dipasangkan dengan konteks bisnis/waktu/transaksi
  const hasQuestionWord =
    /\b(berapa|bagaimana|gimana|apa saja|apa yang|ada berapa|mana)\b/i.test(trimmed);
  const hasBusinessContext =
    /\b(penjualan|pemasukan|pengeluaran|transaksi|produk|barang|bisnis|usaha|profit|kas|saldo|hari ini|kemarin|minggu ini|minggu lalu|bulan ini|bulan lalu)\b/i.test(
      trimmed
    );

  return hasQuestionWord && hasBusinessContext;
}
