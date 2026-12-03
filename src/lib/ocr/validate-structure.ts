import {
  needsReviewField,
  readField,
  unreadField,
  type OcrField,
  type ReceiptDraft,
  type ReceiptItem,
} from "./types";

/**
 * =====================================================================
 * VALIDASI STRUKTUR NOTA DARI MODEL VISION — anti angka karangan.
 * =====================================================================
 * Output model vision adalah DATA TAK TERPERCAYA. Fungsi murni ini
 * mengubahnya menjadi ReceiptDraft dengan status per field:
 *
 * - "read"         : nilai valid DAN berpijak pada transkripsi (rawText)
 * - "needs_review" : nilai valid tetapi TIDAK ditemukan di transkripsi,
 *                    tidak konsisten (qty × harga ≠ subtotal, jumlah item
 *                    ≠ total), atau tanggal di masa depan
 * - "unread"       : kosong/tidak valid → null, TIDAK PERNAH ditebak
 *
 * Status "read" tidak pernah diberikan hanya karena model bilang begitu.
 * Saat disimpan, server tetap memvalidasi ulang (validateTransaction).
 */

const MAX_ITEMS = 50;
const MAX_MONEY = 1_000_000_000_000; // batas numeric(14,2)
const MAX_QTY = 100_000;

/** Toleransi pembulatan Rupiah */
const MONEY_TOLERANCE = 1;

export interface ReceiptStructureResult {
  draft: ReceiptDraft;
  warnings: string[];
  /** true bila model menyatakan gambar bukan nota */
  notReceipt: boolean;
}

/* ------------------------------------------------------------------ */
/* Angka                                                               */
/* ------------------------------------------------------------------ */

/**
 * Semua kemungkinan nilai angka yang TERTULIS di teks nota.
 * "25.000" → 25000 · "1.250.000,00" → 1250000 · "12,5" → 12.5 & 125 ·
 * "Rp15.000" → 15000. Sengaja longgar (beberapa tafsiran per token)
 * agar tidak salah menuduh; yang dicek hanya keberadaan, bukan makna.
 */
export function amountsInText(text: string): Set<number> {
  const out = new Set<number>();
  for (const m of text.matchAll(/\d[\d.,]*/g)) {
    const token = m[0].replace(/[.,]+$/, "");
    if (!token) continue;
    const digitsOnly = token.replace(/[.,]/g, "");
    if (digitsOnly.length > 15) continue;
    out.add(Number(digitsOnly));
    const dec = token.match(/^(.*?)[.,](\d{1,2})$/);
    if (dec) {
      const intPart = dec[1].replace(/[.,]/g, "") || "0";
      out.add(Number(intPart));
      out.add(Number(`${intPart}.${dec[2]}`));
    }
  }
  return out;
}

function isGrounded(value: number, amounts: Set<number>): boolean {
  for (const a of amounts) if (Math.abs(a - value) < 0.01) return true;
  return false;
}

/**
 * Angka dari output model: number, atau string seperti "25000",
 * "25.000", "Rp 25.000", "12,5". Selain itu → null.
 */
export function toNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  const s = value.replace(/rp\.?/gi, "").replace(/\s/g, "");
  if (!/^\d[\d.,]*$/.test(s)) return null;
  const dec = s.match(/^(\d+)[.,](\d{1,2})$/);
  if (dec) return Number(`${dec[1]}.${dec[2]}`);
  const n = Number(s.replace(/[.,]/g, ""));
  return Number.isFinite(n) ? n : null;
}

function moneyField(value: unknown, amounts: Set<number>): OcrField<number> {
  const n = toNumber(value);
  if (n === null || n <= 0 || n > MAX_MONEY) return unreadField<number>();
  const rounded = Math.round(n * 100) / 100;
  return isGrounded(rounded, amounts) ? readField(rounded) : needsReviewField(rounded);
}

function qtyField(value: unknown, amounts: Set<number>): OcrField<number> {
  const n = toNumber(value);
  if (n === null || n <= 0 || n > MAX_QTY) return unreadField<number>();
  const rounded = Math.round(n * 100) / 100;
  // qty 1 sering tidak tercetak di nota → tetap dianggap wajar
  return rounded === 1 || isGrounded(rounded, amounts)
    ? readField(rounded)
    : needsReviewField(rounded);
}

/* ------------------------------------------------------------------ */
/* Teks & tanggal                                                      */
/* ------------------------------------------------------------------ */

function normalizeText(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function textField(value: unknown, rawTextNorm: string, maxLen: number): OcrField<string> {
  if (typeof value !== "string") return unreadField<string>();
  const clean = value.replace(/\s+/g, " ").trim().slice(0, maxLen);
  if (!clean) return unreadField<string>();
  const norm = normalizeText(clean);
  return norm && rawTextNorm.includes(norm) ? readField(clean) : needsReviewField(clean);
}

function isRealDate(iso: string): boolean {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return (
    d.getUTCFullYear() === Number(m[1]) &&
    d.getUTCMonth() === Number(m[2]) - 1 &&
    d.getUTCDate() === Number(m[3])
  );
}

/** Bentuk-bentuk umum tanggal yang mungkin tercetak di nota */
function dateAppearsInText(iso: string, rawText: string): boolean {
  const [y, mo, d] = iso.split("-");
  const yy = y.slice(2);
  const dn = String(Number(d));
  const mn = String(Number(mo));
  const compact = rawText.replace(/\s/g, "");
  const variants = [
    `${y}-${mo}-${d}`,
    `${y}/${mo}/${d}`,
    ...[d, dn].flatMap((dd) =>
      [mo, mn].flatMap((mm) =>
        [y, yy].flatMap((yr) => ["/", "-", "."].map((sep) => `${dd}${sep}${mm}${sep}${yr}`))
      )
    ),
  ];
  return variants.some((v) => compact.includes(v));
}

function dateField(
  value: unknown,
  rawText: string,
  todayIso: string,
  warnings: string[]
): OcrField<string> {
  if (typeof value !== "string" || !isRealDate(value.trim())) return unreadField<string>();
  const iso = value.trim();
  if (iso > todayIso) {
    warnings.push("Tanggal pada draf ada di masa depan — periksa kembali tanggal nota.");
    return needsReviewField(iso);
  }
  return dateAppearsInText(iso, rawText) ? readField(iso) : needsReviewField(iso);
}

/* ------------------------------------------------------------------ */
/* Draft                                                               */
/* ------------------------------------------------------------------ */

function emptyDraft(): ReceiptDraft {
  return {
    shop_name: unreadField<string>(),
    transacted_at: unreadField<string>(),
    items: [],
    total: unreadField<number>(),
  };
}

function demote<T>(f: OcrField<T>): OcrField<T> {
  return f.status === "read" && f.value !== null ? needsReviewField(f.value) : f;
}

/**
 * Validasi struktur mentah model vision → ReceiptDraft + peringatan jujur.
 * @param structured objek JSON mentah dari model (tak terpercaya)
 * @param rawText    transkripsi teks nota (dasar cek silang)
 * @param todayIso   "YYYY-MM-DD" hari ini (kalender Jakarta)
 */
export function validateReceiptStructure(
  structured: unknown,
  rawText: string,
  todayIso: string
): ReceiptStructureResult {
  const warnings: string[] = [];

  if (typeof structured !== "object" || structured === null || Array.isArray(structured)) {
    return {
      draft: emptyDraft(),
      warnings: ["Struktur nota dari AI tidak valid — silakan isi manual."],
      notReceipt: false,
    };
  }
  const obj = structured as Record<string, unknown>;

  if (obj.is_receipt === false) {
    return {
      draft: emptyDraft(),
      warnings: ["Gambar sepertinya bukan nota/struk. Coba foto ulang notanya dengan jelas."],
      notReceipt: true,
    };
  }

  const amounts = amountsInText(rawText);
  const rawNorm = normalizeText(rawText);

  const items: ReceiptItem[] = (Array.isArray(obj.items) ? obj.items : [])
    .filter((it): it is Record<string, unknown> => typeof it === "object" && it !== null)
    .slice(0, MAX_ITEMS)
    .map((it) => {
      const item: ReceiptItem = {
        name: textField(it.name, rawNorm, 160),
        quantity: qtyField(it.quantity, amounts),
        unit_price: moneyField(it.unit_price, amounts),
        total: moneyField(it.total, amounts),
      };
      const q = item.quantity.value;
      const p = item.unit_price.value;
      const t = item.total.value;
      if (q !== null && p !== null && t !== null && Math.abs(q * p - t) > MONEY_TOLERANCE) {
        item.unit_price = demote(item.unit_price);
        item.total = demote(item.total);
      }
      return item;
    })
    .filter((it) => it.name.value !== null || it.total.value !== null || it.unit_price.value !== null);

  if (Array.isArray(obj.items) && obj.items.length > MAX_ITEMS) {
    warnings.push(`Hanya ${MAX_ITEMS} item pertama yang ditampilkan.`);
  }

  let total = moneyField(obj.total, amounts);

  // Jumlah subtotal item vs total tercetak (selisih bisa karena pajak/diskon)
  const itemTotals = items.map((i) => i.total.value);
  if (total.value !== null && itemTotals.length > 0 && itemTotals.every((v) => v !== null)) {
    const sum = (itemTotals as number[]).reduce((a, b) => a + b, 0);
    if (Math.abs(sum - total.value) > MONEY_TOLERANCE) {
      total = demote(total);
      warnings.push(
        "Jumlah subtotal item berbeda dengan total nota (mungkin ada pajak, diskon, atau salah baca) — periksa totalnya."
      );
    }
  }

  const draft: ReceiptDraft = {
    shop_name: textField(obj.shop_name, rawNorm, 160),
    transacted_at: dateField(obj.date, rawText, todayIso, warnings),
    items,
    total,
  };

  const all = [
    draft.shop_name,
    draft.transacted_at,
    draft.total,
    ...items.flatMap((i) => [i.name, i.quantity, i.unit_price, i.total]),
  ];
  const review = all.filter((f) => f.status === "needs_review").length;
  if (review > 0) {
    warnings.push(`${review} isian ditandai "perlu dicek" karena tidak cocok dengan teks nota.`);
  }
  if (draft.total.value === null) {
    warnings.push("Total nota tidak terbaca — isi total secara manual.");
  }

  return { draft, warnings, notReceipt: false };
}
