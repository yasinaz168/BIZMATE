import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Ganti kata sandi di Pengaturan:
 * - Wajib kata sandi lama yang benar (diverifikasi server).
 * - Validasi kata sandi baru sebelum memanggil Supabase.
 * - Berhasil → updateUser + perangkat lain dikeluarkan.
 */

const h = vi.hoisted(() => ({
  user: { id: "user-1", email: "pemilik@contoh.test" } as { id: string; email?: string } | null,
  verify: "ok" as string,
  limitAllowed: true,
  updateError: null as null | { code?: string; message: string },
  calls: { update: [] as unknown[], signOut: [] as unknown[], verify: [] as unknown[] },
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: h.user } }),
      updateUser: async (attrs: unknown) => {
        h.calls.update.push(attrs);
        return { error: h.updateError };
      },
      signOut: async (opts: unknown) => {
        h.calls.signOut.push(opts);
        return { error: null };
      },
    },
  }),
}));
vi.mock("@/lib/supabase/verify-password", () => ({
  verifyCurrentPassword: async (email: string, pw: string) => {
    h.calls.verify.push([email, pw]);
    return h.verify;
  },
}));
vi.mock("@/lib/rate-limit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/rate-limit")>()),
  checkRateLimit: async () => ({ allowed: h.limitAllowed, outcome: "ok", retryAfterSeconds: 1 }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { changePasswordAction } from "./actions";

function form(current: string, next: string, confirm = next): FormData {
  const fd = new FormData();
  fd.set("current-password", current);
  fd.set("new-password", next);
  fd.set("confirm-password", confirm);
  return fd;
}

beforeEach(() => {
  h.user = { id: "user-1", email: "pemilik@contoh.test" };
  h.verify = "ok";
  h.limitAllowed = true;
  h.updateError = null;
  h.calls = { update: [], signOut: [], verify: [] };
});

describe("changePasswordAction", () => {
  it("menolak bila sesi tidak ada", async () => {
    h.user = null;
    const res = await changePasswordAction(null, form("lama12345", "baru12345"));
    expect(res.error).toMatch(/login ulang/);
    expect(h.calls.update).toHaveLength(0);
  });

  it("menolak kata sandi lama yang salah — tidak mengganti apa pun", async () => {
    h.verify = "wrong";
    const res = await changePasswordAction(null, form("salah1234", "baru12345"));
    expect(res.error).toBe("Kata sandi lama salah.");
    expect(h.calls.update).toHaveLength(0);
    expect(h.calls.signOut).toHaveLength(0);
  });

  it("validasi kata sandi baru dijalankan sebelum cek ke Supabase", async () => {
    expect((await changePasswordAction(null, form("lama12345", "pendek"))).error).toMatch(/minimal 8/);
    expect((await changePasswordAction(null, form("lama12345", "baru12345", "beda12345"))).error).toMatch(/tidak sama/);
    expect((await changePasswordAction(null, form("lama12345", "lama12345"))).error).toMatch(/berbeda/);
    expect((await changePasswordAction(null, form("", "baru12345"))).error).toMatch(/kata sandi lama/);
    expect(h.calls.verify).toHaveLength(0);
  });

  it("rate limit aktif → ditolak tanpa mengecek kata sandi", async () => {
    h.limitAllowed = false;
    const res = await changePasswordAction(null, form("lama12345", "baru12345"));
    expect(res.error).toMatch(/Terlalu banyak/);
    expect(h.calls.verify).toHaveLength(0);
  });

  it("berhasil: verifikasi email pengguna sendiri, ganti, dan keluarkan perangkat lain", async () => {
    const res = await changePasswordAction(null, form("lama12345", "baru12345"));
    expect(res.success).toMatch(/berhasil diganti/);
    expect(h.calls.verify).toEqual([["pemilik@contoh.test", "lama12345"]]);
    expect(h.calls.update).toEqual([{ password: "baru12345", current_password: "lama12345" }]);
    expect(h.calls.signOut).toEqual([{ scope: "others" }]);
  });

  it("error Supabase tidak membocorkan detail internal", async () => {
    h.updateError = { code: "unexpected_failure", message: "db timeout at gotrue internal" };
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = await changePasswordAction(null, form("lama12345", "baru12345"));
    expect(res.error).toBe("Gagal mengganti kata sandi. Coba lagi beberapa saat.");
    expect(JSON.stringify(spy.mock.calls)).not.toContain("baru12345");
    spy.mockRestore();
  });
});
