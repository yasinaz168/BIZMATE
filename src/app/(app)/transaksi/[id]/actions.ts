"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { logDbError } from "@/lib/server-log";
import { isValidUUID } from "@/lib/transactions/detail";

/**
 * SERVER ACTION — Batalkan transaksi (void) via RPC void_sale (migration 00010).
 *
 * - Kepemilikan diverifikasi DI DATABASE (auth.uid() → bisnis pemanggil);
 *   action ini tidak pernah mengirim business_id.
 * - Stok produk dikembalikan atomik oleh RPC; transaksi tidak dihapus
 *   (tetap tersimpan sebagai jejak audit dengan status 'void').
 * - Idempotent: membatalkan dua kali tidak mengembalikan stok dua kali.
 */

export type VoidSaleResult =
  | { ok: true; alreadyVoid: boolean; restoredItems: number }
  | { ok: false; error: string };

const KNOWN_ERRORS = [
  "Transaksi tidak ditemukan.",
  "Alasan pembatalan maksimal",
  "Sesi tidak valid",
  "Profil bisnis belum ada.",
  "ID transaksi wajib",
] as const;

export async function voidSaleAction(
  transactionId: string,
  reason: string
): Promise<VoidSaleResult> {
  const id = String(transactionId ?? "").trim();
  if (!isValidUUID(id)) {
    return { ok: false, error: "ID transaksi tidak valid." };
  }

  const cleanReason = String(reason ?? "").trim();
  if (cleanReason.length > 300) {
    return { ok: false, error: "Alasan pembatalan maksimal 300 karakter." };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { ok: false, error: "Sesi berakhir. Silakan login ulang." };
  }

  const { data, error } = await supabase.rpc("void_sale", {
    p_transaction_id: id,
    p_reason: cleanReason || null,
  });

  if (error) {
    logDbError(
      { route: "transaksi/[id]/actions", table: "void_sale", op: "update", step: "batalkan transaksi" },
      error
    );
    const known = KNOWN_ERRORS.some((prefix) => error.message.startsWith(prefix));
    return {
      ok: false,
      error: known
        ? error.message
        : "Gagal membatalkan transaksi. Pastikan migration 00010 sudah dijalankan, lalu coba lagi.",
    };
  }

  const result = (data ?? {}) as { already_void?: unknown; restored_items?: unknown };

  revalidatePath("/", "layout"); // dashboard, laporan, header ikut terbaru
  revalidatePath("/produk"); // stok kembali
  revalidatePath("/transaksi");

  return {
    ok: true,
    alreadyVoid: result.already_void === true,
    restoredItems: Number(result.restored_items ?? 0) || 0,
  };
}
