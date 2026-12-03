import { describe, expect, it } from "vitest";
import { isFreshRecoverySession, validateNewPassword } from "./password";

describe("validateNewPassword", () => {
  it("menerima kata sandi valid", () => {
    expect(validateNewPassword("rahasia123", "rahasia123")).toBeNull();
    expect(validateNewPassword("rahasia123", "rahasia123", "lama12345")).toBeNull();
  });

  it("menolak terlalu pendek, terlalu panjang, dan hanya spasi", () => {
    expect(validateNewPassword("abc", "abc")).toMatch(/minimal 8/);
    const long = "a".repeat(73);
    expect(validateNewPassword(long, long)).toMatch(/maksimal 72/);
    expect(validateNewPassword("        ", "        ")).toMatch(/spasi/);
  });

  it("menolak konfirmasi berbeda", () => {
    expect(validateNewPassword("rahasia123", "rahasia124")).toMatch(/tidak sama/);
  });

  it("menolak kata sandi baru yang sama dengan lama", () => {
    expect(validateNewPassword("rahasia123", "rahasia123", "rahasia123")).toMatch(/berbeda/);
  });
});

describe("isFreshRecoverySession", () => {
  const now = 1_800_000_000;

  it("menerima sesi dari link pemulihan yang masih baru", () => {
    expect(isFreshRecoverySession([{ method: "recovery", timestamp: now - 60 }], now)).toBe(true);
  });

  it("menolak sesi login biasa (password / otp)", () => {
    expect(isFreshRecoverySession([{ method: "password", timestamp: now }], now)).toBe(false);
    expect(isFreshRecoverySession([{ method: "otp", timestamp: now }], now)).toBe(false);
  });

  it("menolak sesi pemulihan yang sudah lama (> 30 menit)", () => {
    expect(isFreshRecoverySession([{ method: "recovery", timestamp: now - 31 * 60 }], now)).toBe(false);
  });

  it("menolak data amr kosong / format aneh", () => {
    expect(isFreshRecoverySession(undefined, now)).toBe(false);
    expect(isFreshRecoverySession(["recovery"], now)).toBe(false);
    expect(isFreshRecoverySession([{ method: "recovery" }], now)).toBe(false);
    expect(isFreshRecoverySession([{ method: "recovery", timestamp: "x" }], now)).toBe(false);
  });
});
