import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Lupa kata sandi & atur ulang:
 * - Minta link: jawaban seragam (tidak membocorkan email terdaftar),
 *   redirect ke /auth/callback → /atur-ulang-password.
 * - Atur ulang: HANYA sesi dari link pemulihan (amr "recovery" baru);
 *   sesi login biasa ditolak tanpa mengubah kata sandi.
 */

const h = vi.hoisted(() => ({
  amr: [] as unknown[],
  claimsError: null as unknown,
  resetError: null as null | { code?: string; status?: number; message: string },
  limitAllowed: true,
  calls: { reset: [] as unknown[], update: [] as unknown[], signOut: [] as unknown[] },
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      resetPasswordForEmail: async (email: string, opts: unknown) => {
        h.calls.reset.push([email, opts]);
        return { error: h.resetError };
      },
      getClaims: async () => ({
        data: h.claimsError ? null : { claims: { sub: "user-1", amr: h.amr } },
        error: h.claimsError,
      }),
      updateUser: async (attrs: unknown) => {
        h.calls.update.push(attrs);
        return { error: null };
      },
      signOut: async (opts: unknown) => {
        h.calls.signOut.push(opts);
        return { error: null };
      },
    },
  }),
}));
vi.mock("@/lib/rate-limit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/rate-limit")>()),
  checkRateLimit: async () => ({ allowed: h.limitAllowed, outcome: "ok", retryAfterSeconds: 1 }),
}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ origin: "https://bizmate.test" }),
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));

import { requestPasswordResetAction, resetPasswordAction } from "./actions";

const now = () => Math.floor(Date.now() / 1000);

function fd(fields: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
}

beforeEach(() => {
  h.amr = [];
  h.claimsError = null;
  h.resetError = null;
  h.limitAllowed = true;
  h.calls = { reset: [], update: [], signOut: [] };
});

describe("requestPasswordResetAction", () => {
  it("menolak email tidak valid", async () => {
    const res = await requestPasswordResetAction(null, fd({ email: "bukan-email" }));
    expect(res.error).toMatch(/tidak valid/);
    expect(h.calls.reset).toHaveLength(0);
  });

  it("mengirim link ke callback → halaman atur ulang", async () => {
    const res = await requestPasswordResetAction(null, fd({ email: " Pemilik@Contoh.test " }));
    expect(res.success).toMatch(/Bila email itu terdaftar/);
    expect(h.calls.reset).toEqual([
      [
        "pemilik@contoh.test",
        { redirectTo: "https://bizmate.test/auth/callback?next=/atur-ulang-password" },
      ],
    ]);
  });

  it("error Supabase lain tetap dijawab seragam (tidak membocorkan akun)", async () => {
    h.resetError = { code: "user_not_found", status: 400, message: "User not found" };
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = await requestPasswordResetAction(null, fd({ email: "x@contoh.test" }));
    spy.mockRestore();
    expect(res.success).toMatch(/Bila email itu terdaftar/);
    expect(res.error).toBeUndefined();
  });

  it("batas kirim email disampaikan ke pengguna", async () => {
    h.resetError = { code: "over_email_send_rate_limit", status: 429, message: "rate" };
    const res = await requestPasswordResetAction(null, fd({ email: "x@contoh.test" }));
    expect(res.error).toMatch(/Terlalu sering/);
  });

  it("rate limit aplikasi → tidak memanggil Supabase", async () => {
    h.limitAllowed = false;
    const res = await requestPasswordResetAction(null, fd({ email: "x@contoh.test" }));
    expect(res.error).toMatch(/Terlalu sering/);
    expect(h.calls.reset).toHaveLength(0);
  });
});

describe("resetPasswordAction", () => {
  const good = { password: "baru12345", "confirm-password": "baru12345" };

  it("menolak sesi login biasa (tanpa link pemulihan)", async () => {
    h.amr = [{ method: "password", timestamp: now() }];
    const res = await resetPasswordAction(null, fd(good));
    expect(res.error).toMatch(/tidak berlaku/);
    expect(h.calls.update).toHaveLength(0);
  });

  it("menolak bila tidak ada sesi / klaim gagal diverifikasi", async () => {
    h.claimsError = new Error("no session");
    const res = await resetPasswordAction(null, fd(good));
    expect(res.error).toMatch(/tidak berlaku/);
    expect(h.calls.update).toHaveLength(0);
  });

  it("sesi pemulihan valid → validasi lalu simpan, keluarkan semua sesi", async () => {
    h.amr = [{ method: "recovery", timestamp: now() - 30 }];
    expect((await resetPasswordAction(null, fd({ password: "pendek", "confirm-password": "pendek" }))).error).toMatch(/minimal 8/);
    await expect(resetPasswordAction(null, fd(good))).rejects.toThrow("REDIRECT:/login?reset=success");
    expect(h.calls.update).toEqual([{ password: "baru12345" }]);
    expect(h.calls.signOut).toEqual([{ scope: "global" }]);
  });
});
