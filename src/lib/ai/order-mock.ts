import {
  detectMoney,
  detectPayment,
  detectQuantity,
  stripMoney,
} from "./mock-parser";
import type { OrderParseResponse } from "@/lib/orders/types";

/**
 * =====================================================================
 * MODE SIMULASI — parser order customer (rule-based, deterministik).
 * =====================================================================
 * DIPAKAI saat LLM_API_KEY kosong atau provider gagal — sama seperti
 * mock-parser transaksi. BUKAN AI sungguhan; hasil tetap berupa DRAFT
 * order yang WAJIB direview & dikonfirmasi pengguna sebelum menjadi
 * transaksi.
 *
 * Aturan yang dijaga (tidak menebak):
 * - Pesan dipecah per baris / koma / titik koma / "dan <angka>".
 * - Setiap segmen butuh TEPAT satu nominal yang bisa ditafsirkan;
 *   segmen tanpa harga atau ambigu (nominal tanpa penanda per/total)
 *   DILEWATI dan dilaporkan di reply — tidak dikarang.
 * - "total RpX" → nominal itu TOTAL segmen; "per/@/seharga" → harga
 *   satuan. Sisanya ambigu → klarifikasi.
 */

const UNIT_TOTAL_ASK = "per satuan atau total";

/** Nama customer dari pola sapaan umum — null bila tidak disebut. */
function detectCustomerName(text: string): string | null {
  const m = text.match(
    /(?:atas\s+nama|namanya|customer|pelanggan|pa?k|bu|kak|sdr\.?|sdri\.?)\s+([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ0-9 .'’-]{0,50})/i
  );
  if (!m) return null;
  const name = m[1].replace(/[\s,.!?:;]+$/g, "").trim();
  return name.length >= 2 ? name.slice(0, 120) : null;
}

/** Bersihkan segmen jadi judul item: buang nominal, tanggal, angka sisa. */
function cleanItemTitle(segment: string): string {
  let t = stripMoney(segment); // nominal & tanggal → spasi
  // sapaan customer & penanda order bukan bagian nama item
  t = t.replace(
    /\b(?:atas\s+nama|namanya|customer|pelanggan|pa?k|bu|kak|sdr\.?|sdri\.?)\s+[A-Za-zÀ-ÿ][\w .'’-]*/gi,
    " "
  );
  // kata kunci total/per & metode bayar
  t = t.replace(/\b(?:total|keseluruhan|ongkir|kirim|ambil|di\s?tempat)\b/gi, " ");
  t = t.replace(/\b(?:seharga|per)\b|@/gi, " ");
  t = t.replace(
    /\b(?:cash|tunai|uang\s+pas|transfer|\btf\b|qris|qr|gopay|dana|ovo|shopeepay|linkaja|e-?wallet|wallet)\b/gi,
    " "
  );
  // angka & satuan sisa (kuantitas)
  t = t.replace(/\b\d+(?:[.,]\d+)?\b/g, " ");
  t = t.replace(/\b(?:pcs|buah|unit|butir|gelas|porsi|mangkuk|cup|liter|kg|pack|pak|lusin|box|dus)\b\.?/gi, " ");
  t = t.replace(/\s{2,}/g, " ").trim();
  return t || "Item pesanan";
}

interface SegmentResult {
  title: string;
  quantity: number;
  unit_price: number;
}

/**
 * Tafsir SATU segmen menjadi item — null bila tidak bisa tanpa menebak.
 * `reason` menjelaskan kenapa dilewati (untuk reply yang jujur).
 */
function parseSegment(segment: string): { item: SegmentResult | null; reason: string | null } {
  const hits = detectMoney(segment);
  if (hits.length === 0) {
    return { item: null, reason: "belum ada harga" };
  }

  const stripped = stripMoney(segment);
  const qty = detectQuantity(stripped);
  const quantity = qty ?? 1;
  const mentionsTotal = /\btotal\b/i.test(segment);
  const mentionsPer = /(\bper\b|@|\bseharga\b)/i.test(segment);

  // total keseluruhan segmen → harga satuan = total / qty (pembagian nyata,
  // tetap dilaporkan apa adanya di preview — user yang konfirmasi)
  const pickTotalHit = (): number | null => {
    if (hits.length === 1) return hits[0].value;
    const totalIdx = segment.search(/\btotal\b/i);
    const after = hits.filter((h) => h.index > totalIdx);
    return after.length ? after[0].value : null;
  };

  if (mentionsTotal) {
    const totalValue = pickTotalHit();
    if (totalValue === null) {
      return { item: null, reason: "bentuk nominal ambigu" };
    }
    const unitPrice = Math.round((totalValue / quantity) * 100) / 100;
    return {
      item: { title: cleanItemTitle(segment), quantity, unit_price: unitPrice },
      reason: null,
    };
  }

  if (hits.length > 1) {
    // multi nominal tanpa penanda → jangan tebak
    return { item: null, reason: "ada beberapa nominal tanpa penjelas" };
  }

  const amount = hits[0].value;
  if (qty && !mentionsPer) {
    // jumlah + 1 nominal tanpa "per/@/seharga" → ambigu (satuan vs total)
    return {
      item: null,
      reason: `nominal untuk ${qty} item belum jelas ${UNIT_TOTAL_ASK}`,
    };
  }

  return {
    item: { title: cleanItemTitle(segment), quantity, unit_price: amount },
    reason: null,
  };
}

/** Pecah pesan multi-item: baris baru, koma, titik koma, "dan <angka>". */
function splitSegments(message: string): string[] {
  return message
    .split(/[\n;]+|,(?=\s*\d)|\s+dan\s+(?=\d)/i)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/** Parser utama Mode Simulasi untuk order customer. */
export function parseOrderSimulation(message: string): OrderParseResponse {
  const text = message.trim();
  const payment = detectPayment(text);
  const customerName = detectCustomerName(text);

  if (text.length < 3) {
    return {
      reply:
        "Tempel pesan order customer apa adanya ya — misalnya " +
        '"2 es teh 15rb, 1 nasi goreng 20rb, bayar qris".',
      customer_name: null,
      payment_method: null,
      items: [],
    };
  }

  const segments = splitSegments(text);
  const items: OrderParseResponse["items"] = [];
  const skipped: string[] = [];

  for (const segment of segments) {
    const { item, reason } = parseSegment(segment);
    if (item) {
      items.push(item);
    } else if (reason) {
      skipped.push(`"${segment.slice(0, 40)}${segment.length > 40 ? "…" : ""}" (${reason})`);
    }
  }

  const total = items.reduce(
    (sum, it) => sum + Math.round(it.quantity * it.unit_price * 100) / 100,
    0
  );
  const totalRounded = Math.round(total);

  if (items.length === 0) {
    return {
      reply:
        "Aku belum menemukan item order yang jelas harganya. Tulis pesan customer " +
        "dengan harga per item (mis. \"2 es teh @15rb\") atau total per baris " +
        "(mis. \"3 paket total 60rb\"), lalu kirim lagi.",
      customer_name: customerName,
      payment_method: payment,
      items: [],
    };
  }

  const replyParts = [
    `Draf order: ${items.length} item, total Rp${totalRounded.toLocaleString("id-ID")}.`,
  ];
  if (customerName) replyParts.push(`Customer: ${customerName}.`);
  if (skipped.length > 0) {
    replyParts.push(
      `Dilewati ${skipped.length} baris yang belum jelas: ${skipped.slice(0, 3).join("; ")}${skipped.length > 3 ? "…" : ""}.`
    );
  }
  replyParts.push("Periksa daftarnya, lalu tekan Konfirmasi untuk menjadikannya transaksi.");

  return {
    reply: replyParts.join(" "),
    customer_name: customerName,
    payment_method: payment,
    items,
  };
}
