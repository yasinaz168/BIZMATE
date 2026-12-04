import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeMockSupabase } from "@/test/mock-supabase";

/**
 * POST /api/assistant/nota — rate limit scope "ocr" ditegakkan SEBELUM
 * provider OCR (berbayar) dipanggil.
 */

const holder = vi.hoisted(() => ({
  client: null as unknown,
  allowed: true,
  scopes: [] as string[],
  recognize: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => holder.client }));
vi.mock("@/lib/supabase/config", () => ({ isSupabaseConfigured: () => true }));
vi.mock("@/lib/rate-limit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/rate-limit")>()),
  checkRateLimit: async (scope: string) => {
    holder.scopes.push(scope);
    return holder.allowed
      ? { allowed: true, outcome: "allowed", retryAfterSeconds: 1 }
      : { allowed: false, outcome: "blocked", retryAfterSeconds: 42 };
  },
}));
vi.mock("@/lib/ocr/provider", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ocr/provider")>();
  return { ...actual, recognizeReceiptImage: holder.recognize };
});

import { POST } from "./route";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

function upload(): Request {
  const fd = new FormData();
  fd.append("image", new File([PNG], "nota.png", { type: "image/png" }));
  return new Request("http://localhost/api/assistant/nota", { method: "POST", body: fd });
}

beforeEach(() => {
  holder.client = makeMockSupabase([]);
  holder.allowed = true;
  holder.scopes = [];
  holder.recognize.mockReset();
  holder.recognize.mockResolvedValue({ provider: "mock", simulation: true, rawText: "[SIMULASI]", confidence: null });
});

describe("rate limit OCR", () => {
  it("diblokir → 429 + Retry-After, provider TIDAK dipanggil", async () => {
    holder.allowed = false;
    const res = await POST(upload());
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("42");
    expect(holder.scopes).toEqual(["ocr"]);
    expect(holder.recognize).not.toHaveBeenCalled();
  });

  it("diizinkan → provider dipanggil dan draft dikembalikan", async () => {
    const res = await POST(upload());
    expect(res.status).toBe(200);
    expect(holder.scopes).toEqual(["ocr"]);
    expect(holder.recognize).toHaveBeenCalledTimes(1);
  });
});
