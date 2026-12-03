import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Kontrak "keluar harus dikonfirmasi":
 * - Header tidak lagi punya tombol yang langsung memanggil signOutAction;
 *   avatar membuka menu profil toko.
 * - signOutAction di area aplikasi HANYA dipanggil dari dialog
 *   konfirmasi (sign-out-confirm.tsx).
 */

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

const header = read("./app-header.tsx");
const menu = read("./profile-menu.tsx");
const confirm = read("./sign-out-confirm.tsx");
const pengaturan = read("../../app/(app)/pengaturan/page.tsx");

describe("keluar lewat konfirmasi", () => {
  it("header & pengaturan tidak memanggil signOutAction langsung", () => {
    for (const src of [header, menu, pengaturan]) {
      expect(src).not.toContain("signOutAction");
    }
  });

  it("header memakai menu profil toko + tombol keluar berkonfirmasi di drawer", () => {
    expect(header).toContain("<ProfileMenu");
    expect(header).toContain("<SignOutButton");
  });

  it("menu profil menampilkan data toko dan membuka dialog, bukan keluar", () => {
    for (const label of ['label="Kategori"', 'label="Telepon"', 'label="Email"']) {
      expect(menu).toContain(label);
    }
    expect(menu).toContain("setConfirmOpen(true)");
    expect(menu).toContain("<SignOutConfirmDialog");
  });

  it("dialog konfirmasi: pertanyaan, Batal, dan Ya keluar memanggil server action", () => {
    expect(confirm).toContain("Apakah kamu yakin ingin keluar?");
    expect(confirm).toContain("Batal");
    expect(confirm).toContain("Ya, keluar");
    expect(confirm).toContain("<form action={signOutAction}");
    expect(confirm).toContain('role="alertdialog"');
  });
});
