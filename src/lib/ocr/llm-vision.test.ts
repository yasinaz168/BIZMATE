import { describe, expect, it, vi } from "vitest";
import { createLlmVisionProvider, extractJsonObject, MAX_VISION_IMAGE_BYTES } from "./llm-vision";
import { OcrInputError, OcrProviderError } from "./provider";
import type { OcrImageInput } from "./types";

/**
 * Provider llm-vision (Groq) — diuji dengan fetch tiruan, TANPA jaringan.
 */

const CONFIG = { apiKey: "test-key-rahasia", baseUrl: "https://api.groq.test/openai/v1", model: "vision-uji" };
const IMAGE: OcrImageInput = { bytes: new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]), mimeType: "image/jpeg" };
const noSleep = async () => {};

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
}

function chat(content: string): Response {
  return jsonResponse({ choices: [{ message: { content } }] });
}

describe("extractJsonObject", () => {
  it("menerima JSON polos maupun di dalam code fence", () => {
    expect(extractJsonObject('{"a":1}')).toEqual({ a: 1 });
    expect(extractJsonObject('```json\n{"a":2}\n```')).toEqual({ a: 2 });
    expect(extractJsonObject("bukan json")).toBeNull();
    expect(extractJsonObject("[1,2]")).toBeNull();
  });
});

describe("createLlmVisionProvider", () => {
  it("sukses → rawText dari raw_text, structured mentah, simulation false", async () => {
    const fetchFn = vi.fn(async () =>
      chat(JSON.stringify({ is_receipt: true, raw_text: "TOKO A\nTOTAL 10.000", total: 10000, items: [] }))
    );
    const provider = createLlmVisionProvider(CONFIG, { fetchFn: fetchFn as unknown as typeof fetch, sleep: noSleep });
    const result = await provider.recognize(IMAGE);

    expect(result.provider).toBe("llm-vision");
    expect(result.simulation).toBe(false);
    expect(result.rawText).toContain("TOTAL 10.000");
    expect((result.structured as Record<string, unknown>).total).toBe(10000);

    // Request: model, gambar data URL, JSON mode, key hanya di header
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.groq.test/openai/v1/chat/completions");
    const body = JSON.parse(String(init.body));
    expect(body.model).toBe("vision-uji");
    expect(body.response_format).toEqual({ type: "json_object" });
    expect(body.messages[0].content[1].image_url.url).toMatch(/^data:image\/jpeg;base64,/);
    expect(String(init.body)).not.toContain("test-key-rahasia");
  });

  it("gambar > 3 MB → OcrInputError tanpa memanggil API", async () => {
    const fetchFn = vi.fn();
    const provider = createLlmVisionProvider(CONFIG, { fetchFn: fetchFn as unknown as typeof fetch });
    await expect(
      provider.recognize({ bytes: new Uint8Array(MAX_VISION_IMAGE_BYTES + 1), mimeType: "image/jpeg" })
    ).rejects.toBeInstanceOf(OcrInputError);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("429 lalu sukses → retry sekali", async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ error: {} }, 429))
      .mockResolvedValueOnce(chat('{"is_receipt":true,"raw_text":"X"}'));
    const provider = createLlmVisionProvider(CONFIG, { fetchFn, sleep: noSleep });
    const result = await provider.recognize(IMAGE);
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(result.rawText).toBe("X");
  });

  it("404 model tidak ada → OcrProviderError yang menyebut OCR_VISION_MODEL", async () => {
    const fetchFn = vi.fn(async () => jsonResponse({ error: { code: "model_not_found" } }, 404));
    const provider = createLlmVisionProvider(CONFIG, { fetchFn: fetchFn as unknown as typeof fetch, sleep: noSleep });
    const err = await provider.recognize(IMAGE).catch((e) => e);
    expect(err).toBeInstanceOf(OcrProviderError);
    expect(err.message).toContain("OCR_VISION_MODEL");
    expect(err.message).not.toContain("test-key-rahasia");
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("output bukan JSON → OcrProviderError, bukan data karangan", async () => {
    const fetchFn = vi.fn(async () => chat("Maaf, saya tidak bisa membaca gambar."));
    const provider = createLlmVisionProvider(CONFIG, { fetchFn: fetchFn as unknown as typeof fetch, sleep: noSleep });
    await expect(provider.recognize(IMAGE)).rejects.toBeInstanceOf(OcrProviderError);
  });

  it("error jaringan dua kali → OcrProviderError", async () => {
    const fetchFn = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    const provider = createLlmVisionProvider(CONFIG, { fetchFn: fetchFn as unknown as typeof fetch, sleep: noSleep });
    await expect(provider.recognize(IMAGE)).rejects.toBeInstanceOf(OcrProviderError);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });
});
