/**
 * PENGECEKAN "BERPIJAK PADA DATA" — mencegah asisten menyebut nominal Rupiah
 * yang tidak berasal dari hasil tool (angka karangan/salah hitung).
 *
 * Nominal pada balasan dianggap sah bila:
 *  - muncul langsung di data tool, ATAU
 *  - merupakan jumlah/selisih dua angka di data tool (mis. selisih, total), ATAU
 *  - muncul di pesan pengguna sendiri.
 * Pengecekan sengaja longgar (menghindari salah-tuduh) namun menangkap
 * angka yang jelas tidak ada dasarnya.
 */

/** Semua angka bulat (≥ 1) dari teks, mis. dari JSON hasil tool */
export function extractNumbers(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(/\d+(?:\.\d+)?/g)) {
    const n = Math.round(Number(m[0]));
    if (Number.isFinite(n) && n > 0) out.push(n);
  }
  return out;
}

/** Nominal "Rp1.250.000" / "Rp 75.000" / "Rp2,5 juta" pada balasan → angka rupiah */
export function extractRupiahAmounts(reply: string): number[] {
  const amounts: number[] = [];
  const re = /Rp\.?\s?(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d+))?\s*(juta|jt|ribu|rb|k)?/gi;
  for (const m of reply.matchAll(re)) {
    let value = Number(m[1].replace(/\./g, ""));
    if (m[2]) value = Number(`${m[1].replace(/\./g, "")}.${m[2]}`);
    const unit = (m[3] ?? "").toLowerCase();
    if (unit === "juta" || unit === "jt") value *= 1_000_000;
    else if (unit === "ribu" || unit === "rb" || unit === "k") value *= 1_000;
    if (Number.isFinite(value) && value > 0) amounts.push(Math.round(value));
  }
  return amounts;
}

/** Nominal pada balasan yang TIDAK berpijak pada data tool / pesan pengguna */
export function findUngroundedAmounts(reply: string, sourceTexts: string[]): number[] {
  const amounts = extractRupiahAmounts(reply);
  if (amounts.length === 0) return [];

  const base = new Set<number>();
  for (const t of sourceTexts) for (const n of extractNumbers(t)) base.add(n);

  const list = [...base].slice(0, 120); // batas wajar → O(n²) kecil
  const derived = new Set<number>(base);
  for (let i = 0; i < list.length; i += 1) {
    for (let j = i + 1; j < list.length; j += 1) {
      derived.add(list[i] + list[j]);
      derived.add(Math.abs(list[i] - list[j]));
    }
  }
  const tolerance = (n: number) => Math.max(1, Math.round(n * 0.001)); // pembulatan ±0,1%
  return amounts.filter((a) => {
    for (const d of derived) if (Math.abs(d - a) <= tolerance(a)) return false;
    return true;
  });
}
