import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { extractRupiahAmounts, findUngroundedAmounts } from "./grounding";
import { extractProviderErrorCode, runAssistant } from "./llm";
import { buildPreviewReply, looksLikeDataQuestion, providerErrorReply } from "./reply";
import type { ValidatedTransaction } from "./types";

const tx = (over: Partial<ValidatedTransaction> = {}): ValidatedTransaction => ({
  type: "income",
  title: "Penjualan kopi susu",
  quantity: 2,
  unit_price: 18000,
  total: 36000,
  payment_method: "cash",
  transacted_at: "2026-11-30",
  notes: "",
  transacted_at_iso: "2026-11-30T05:00:00.000Z",
  ...over,
});

describe("buildPreviewReply", () => {
  it("menegaskan BELUM tersimpan & merinci kuantitas × harga = total", () => {
    const r = buildPreviewReply(tx(), "Terima kasih! Transaksi sudah tercatat.");
    expect(r).toContain("Pemasukan: Penjualan kopi susu");
    expect(r).toContain("2 × Rp18.000 = Rp36.000");
    expect(r).toContain("Tunai");
    expect(r).toContain("belum tersimpan");
    expect(r).not.toMatch(/sudah tercatat/i); // kalimat menyesatkan LLM dibuang
  });
  it("menyebut harga katalog bila LLM menandainya; metode kosong dijelaskan", () => {
    const r = buildPreviewReply(tx({ payment_method: null, quantity: 1, total: 18000 }), "harga dari katalog");
    expect(r).toContain("Harga diambil dari katalog");
    expect(r).toContain("metode bayar belum dipilih");
    expect(r).not.toContain("×");
  });
});

describe("providerErrorReply", () => {
  it("429 → pesan kuota spesifik; penyebab lain berbeda satu sama lain", () => {
    expect(providerErrorReply("http_4xx", 429)).toContain("batas kuota");
    const texts = new Set(
      ["timeout", "network_error", "parse_error", "http_4xx"].map((r) => providerErrorReply(r))
    );
    expect(texts.size).toBe(4);
  });
});

describe("kesalahan konfigurasi provider → petunjuk yang bisa ditindak", () => {
  it("model_not_found / 404 → periksa LLM_MODEL; invalid_api_key / 401 → periksa LLM_API_KEY", () => {
    expect(providerErrorReply("http_4xx", 404, "model_not_found")).toContain("LLM_MODEL");
    expect(providerErrorReply("http_4xx", 401, "invalid_api_key")).toContain("LLM_API_KEY");
    expect(providerErrorReply("http_4xx", 403)).toContain("LLM_API_KEY");
  });
  it("extractProviderErrorCode hanya mengambil token aman", () => {
    expect(extractProviderErrorCode(JSON.stringify({ error: { code: "model_not_found", message: "rahasia" } }))).toBe(
      "model_not_found"
    );
    expect(extractProviderErrorCode(JSON.stringify({ error: { code: "ada spasi & aneh!" } }))).toBeUndefined();
    expect(extractProviderErrorCode("bukan json")).toBeUndefined();
  });
  it("runAssistant: 404 model_not_found → pesan LLM_MODEL (bukan generik), tercatat di log tanpa body", async () => {
    vi.stubEnv("LLM_API_KEY", "test-key");
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: false,
      status: 404,
      headers: { get: () => null },
      text: async () =>
        JSON.stringify({ error: { code: "model_not_found", message: "The model `x` does not exist RAHASIA-BODY" } }),
    } as unknown as Response);
    const res = await runAssistant([{ role: "user", content: "halo" }], "Toko");
    expect(res.parsed.reply).toContain("LLM_MODEL");
    const logged = errSpy.mock.calls.map((c) => c.join(" ")).join("\n");
    expect(logged).toContain("model_not_found");
    expect(logged).not.toContain("RAHASIA-BODY");
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });
});

describe("looksLikeDataQuestion", () => {
  it("mengenali pertanyaan data, bukan kalimat pencatatan atau sapaan", () => {
    expect(looksLikeDataQuestion("Berapa omzet bulan ini?")).toBe(true);
    expect(looksLikeDataQuestion("stok apa yang habis")).toBe(true);
    expect(looksLikeDataQuestion("berapa penjualan hari ini?")).toBe(true);
    expect(looksLikeDataQuestion("Tadi jual 2 kopi susu tunai")).toBe(false);
    expect(looksLikeDataQuestion("Saya beli gula 50rb")).toBe(false);
    expect(looksLikeDataQuestion("halo?")).toBe(false);
    expect(looksLikeDataQuestion("kamu bisa apa?")).toBe(false);
    expect(looksLikeDataQuestion("maksudnya?")).toBe(false);
  });
});

describe("grounding — angka berpijak pada data", () => {
  const data = JSON.stringify({ income: 2150000, expense: 790000, net: 1360000, average_sale: 307143 });

  it("mengekstrak nominal Rp berbagai bentuk", () => {
    expect(extractRupiahAmounts("Rp1.250.000 dan Rp 75.000, Rp2,5 juta, Rp300rb")).toEqual([
      1250000, 75000, 2500000, 300000,
    ]);
  });
  it("angka dari tool / selisih / jumlah dianggap sah", () => {
    expect(findUngroundedAmounts("Omzet Rp2.150.000, pengeluaran Rp790.000", [data])).toEqual([]);
    expect(findUngroundedAmounts("Selisihnya Rp1.360.000", [data])).toEqual([]);
    expect(findUngroundedAmounts("Gabungan Rp2.940.000", [data])).toEqual([]); // 2.150.000 + 790.000
  });
  it("angka karangan ditandai", () => {
    expect(findUngroundedAmounts("Omzet Rp9.999.000", [data])).toEqual([9999000]);
  });
  it("angka yang disebut pengguna sendiri sah", () => {
    expect(findUngroundedAmounts("Total Rp225.000", ["3 kaos 75000", data])).toEqual([225000]);
  });
});

describe("runAssistant — fallback tidak lagi generik berulang", () => {
  beforeEach(() => {
    vi.stubEnv("LLM_API_KEY", "test-key");
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("429 + pertanyaan data → pesan kuota (bukan 'catat sebagai pemasukan' / 'belum menangkap')", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: false,
      status: 429,
      headers: { get: () => "30" },
      json: async () => ({}),
    } as unknown as Response);
    const res = await runAssistant([{ role: "user", content: "Berapa omzet bulan ini?" }], "Toko");
    expect(res.status).toBe("provider_error");
    expect(res.statusCode).toBe(429);
    expect(res.parsed.reply).toContain("batas kuota");
    expect(res.parsed.reply).not.toMatch(/pemasukan|belum menangkap/i);
  });

  it("5xx + kalimat tak dikenali → penyebab sebenarnya, bukan kalimat generik", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: false,
      status: 500,
      headers: { get: () => null },
      json: async () => ({}),
    } as unknown as Response);
    const res = await runAssistant([{ role: "user", content: "asdf qwer" }], "Toko");
    expect(res.parsed.reply).toContain("tidak dapat dihubungi");
  });

  it("tanpa key + pertanyaan data → jelaskan keterbatasan Mode Simulasi", async () => {
    vi.stubEnv("LLM_API_KEY", "");
    const res = await runAssistant([{ role: "user", content: "stok apa yang habis?" }], "Toko");
    expect(res.status).toBe("simulation");
    expect(res.parsed.reply).toContain("Mode Simulasi");
  });
});
