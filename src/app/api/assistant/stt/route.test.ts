import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeMockSupabase } from "@/test/mock-supabase";

/**
 * POST /api/assistant/stt — audit P1: route WAJIB menolak request tanpa
 * sesi (401) dan menegakkan rate limit scope "stt" (429) SEBELUM body
 * dibaca dan SEBELUM provider STT (berbayar) dipanggil.
 */

const holder = vi.hoisted(() => ({
  client: null as unknown,
  allowed: true,
  scopes: [] as string[],
  transcribe: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => holder.client }));
vi.mock("@/lib/supabase/config", () => ({ isSupabaseConfigured: () => true }));
vi.mock("@/lib/rate-limit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/rate-limit")>()),
  checkRateLimit: async (scope: string) => {
    holder.scopes.push(scope);
    return holder.allowed
      ? { allowed: true, outcome: "ok", retryAfterSeconds: 1 }
      : { allowed: false, outcome: "blocked", retryAfterSeconds: 42 };
  },
}));
vi.mock("@/lib/stt/registry", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/stt/registry")>();
  return {
    ...actual,
    registerSttProviders: () => ({ transcribe: holder.transcribe }),
  };
});

import { POST } from "./route";

function upload(): Request {
  const fd = new FormData();
  fd.append("audio", new File([new Uint8Array([1, 2, 3, 4])], "rec.webm", { type: "audio/webm" }));
  return new Request("http://localhost/api/assistant/stt", { method: "POST", body: fd });
}

beforeEach(() => {
  holder.client = makeMockSupabase([]);
  holder.allowed = true;
  holder.scopes = [];
  holder.transcribe.mockReset();
  holder.transcribe.mockResolvedValue({ provider: "mock", simulation: true, text: "halo" });
});

describe("POST /api/assistant/stt — auth & rate limit", () => {
  it("tanpa sesi → 401, rate limit & provider TIDAK dipanggil", async () => {
    holder.client = { auth: { getUser: async () => ({ data: { user: null } }) } };
    const res = await POST(upload());
    expect(res.status).toBe(401);
    expect(holder.scopes).toEqual([]);
    expect(holder.transcribe).not.toHaveBeenCalled();
  });

  it("diblokir → 429 + Retry-After, provider TIDAK dipanggil", async () => {
    holder.allowed = false;
    const res = await POST(upload());
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("42");
    expect(holder.scopes).toEqual(["stt"]);
    expect(holder.transcribe).not.toHaveBeenCalled();
  });

  it("login + diizinkan → provider dipanggil sekali dan teks dikembalikan", async () => {
    const res = await POST(upload());
    expect(res.status).toBe(200);
    expect(holder.scopes).toEqual(["stt"]);
    expect(holder.transcribe).toHaveBeenCalledTimes(1);
    const body = (await res.json()) as { text: string };
    expect(body.text).toBe("halo");
  });

  it("body bukan multipart → 400, provider TIDAK dipanggil", async () => {
    const req = new Request("http://localhost/api/assistant/stt", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
    expect(holder.transcribe).not.toHaveBeenCalled();
  });
});
