import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeMockSupabase, type MockSupabase, type QueryResult } from "@/test/mock-supabase";

/**
 * confirmOrderAction — race konfirmasi vs batal (audit P1).
 *
 * Status order DIKLAIM dulu (pending → confirmed, guard status pending)
 * SEBELUM transaksi dibuat. Pembatalan memakai guard yang sama, jadi
 * hanya satu yang menang — tidak mungkin order 'cancelled' tetapi
 * transaksinya tercatat di laporan.
 *
 * Urutan query (mock mengembalikan hasil berurutan):
 *   businesses → orders(fetch) → orders(klaim) → transactions(insert)
 *   → orders(set transaction_id)
 */

const holder = vi.hoisted(() => ({ client: null as unknown }));

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => holder.client }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { confirmOrderAction } from "./actions";

const ORDER_ID = "11111111-2222-4333-8444-555555555555";
const TX_ID = "99999999-8888-4777-8666-555555555555";
const BIZ = { data: { id: "biz-1" }, error: null };

function order(status: string, transactionId: string | null = null): QueryResult {
  return {
    data: {
      id: ORDER_ID,
      business_id: "biz-1",
      customer_name: "Budi",
      parsed_items: [{ title: "Nasi goreng", quantity: 2, unit_price: 15000 }],
      payment_method: "cash",
      status,
      transaction_id: transactionId,
    },
    error: null,
  };
}

function client(results: QueryResult[]): MockSupabase {
  const c = makeMockSupabase(results);
  holder.client = c;
  return c;
}

const ordersUpdates = (c: MockSupabase) =>
  c.updates.filter((u) => u.table === "orders").map((u) => u.payload);
const txInserts = (c: MockSupabase) => c.inserts.filter((i) => i.table === "transactions");

beforeEach(() => {
  holder.client = null;
});

describe("confirmOrderAction — klaim status sebelum membuat transaksi", () => {
  it("jalur normal: klaim status → insert transaksi → simpan transaction_id", async () => {
    const c = client([
      BIZ,
      order("pending"),
      { data: { id: ORDER_ID }, error: null }, // klaim sukses
      { data: { id: TX_ID, total: 30000 }, error: null }, // insert transaksi
      { data: null, error: null }, // set transaction_id
    ]);

    const res = await confirmOrderAction(ORDER_ID);

    expect(res).toEqual({ status: "confirmed", transactionId: TX_ID, total: 30000 });
    expect(ordersUpdates(c)).toEqual([{ status: "confirmed" }, { transaction_id: TX_ID }]);
    expect(txInserts(c)).toHaveLength(1);
  });

  it("RACE: pembatalan menang lebih dulu → TIDAK ada transaksi dibuat", async () => {
    const c = client([
      BIZ,
      order("pending"),
      { data: null, error: null }, // klaim gagal: status sudah bukan pending
      order("cancelled"), // kondisi terbaru
    ]);

    const res = await confirmOrderAction(ORDER_ID);

    expect(res.status).toBe("error");
    if (res.status === "error") expect(res.message).toMatch(/dibatalkan/);
    expect(txInserts(c)).toHaveLength(0);
  });

  it("klaim kalah oleh konfirmasi lain → already_confirmed, tanpa insert", async () => {
    const c = client([
      BIZ,
      order("pending"),
      { data: null, error: null },
      order("confirmed", TX_ID),
    ]);

    const res = await confirmOrderAction(ORDER_ID);

    expect(res).toEqual({ status: "already_confirmed", transactionId: TX_ID });
    expect(txInserts(c)).toHaveLength(0);
  });

  it("insert transaksi gagal → status dikembalikan ke pending (kompensasi)", async () => {
    const c = client([
      BIZ,
      order("pending"),
      { data: { id: ORDER_ID }, error: null },
      { data: null, error: { code: "XX000", message: "db down" } }, // insert gagal
      { data: null, error: null }, // kompensasi
    ]);
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await confirmOrderAction(ORDER_ID);
    spy.mockRestore();

    expect(res.status).toBe("error");
    expect(ordersUpdates(c)).toEqual([{ status: "confirmed" }, { status: "pending" }]);
  });

  it("SELF-HEAL: confirmed tanpa transaction_id → lanjut insert (idempotent), tanpa klaim ulang", async () => {
    const c = client([
      BIZ,
      order("confirmed", null),
      { data: null, error: { code: "23505", message: "dup" } }, // transaksi sudah ada
      { data: { id: TX_ID, total: 30000, source: "ai_order" }, error: null }, // read-back
      { data: null, error: null }, // set transaction_id
    ]);

    const res = await confirmOrderAction(ORDER_ID);

    expect(res).toEqual({ status: "confirmed", transactionId: TX_ID, total: 30000 });
    expect(ordersUpdates(c)).toEqual([{ transaction_id: TX_ID }]);
  });

  it("confirmed dengan transaction_id → already_confirmed, tanpa query tulis", async () => {
    const c = client([BIZ, order("confirmed", TX_ID)]);

    const res = await confirmOrderAction(ORDER_ID);

    expect(res).toEqual({ status: "already_confirmed", transactionId: TX_ID });
    expect(c.updates).toHaveLength(0);
    expect(c.inserts).toHaveLength(0);
  });
});
