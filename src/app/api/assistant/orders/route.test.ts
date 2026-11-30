import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeMockSupabase, type QueryResult } from "@/test/mock-supabase";

/**
 * Pengujian kontrak POST /api/assistant/orders (AI Order Intelligence).
 *
 * Dijaga:
 * - business_id SELALU dari lookup server (owner_id), tidak dari body.
 * - total order dihitung ULANG server-side (validateOrderDraft), bukan
 *   dipercaya dari parser.
 * - Idempotency: request_id sama → replay order lama (tanpa baris baru).
 * - Route TIDAK pernah menulis ke tabel transactions (konfirmasi terpisah).
 */

const holder = vi.hoisted(() => ({
  client: null as unknown,
  parseResult: null as unknown,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => holder.client,
}));

vi.mock("@/lib/supabase/config", () => ({
  isSupabaseConfigured: () => true,
}));

vi.mock("@/lib/ai/order-llm", () => ({
  runOrderParser: async () => holder.parseResult,
}));

import { POST } from "./route";

const REQUEST_ID = "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d";

const ORDER_MESSAGE = "2 es teh 15rb, bayar qris";

function orderRequest(
  body: Record<string, unknown> = {
    message: ORDER_MESSAGE,
    request_id: REQUEST_ID,
  }
): Request {
  return new Request("http://localhost/api/assistant/orders", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

/** Hasil parser yang lolos validasi (dipakai hampir semua test). */
function parsedResult(overrides: Record<string, unknown> = {}) {
  return {
    parsed: {
      reply: "Draf order siap.",
      customer_name: "Budi",
      payment_method: "qris",
      items: [{ title: "Es Teh", quantity: 2, unit_price: 15000 }],
      ...overrides,
    },
    simulationMode: true,
    status: "simulation",
    reason: "no_key",
  };
}

function businessRow() {
  return { data: { id: "biz-1", name: "Warung A" }, error: null };
}

function insertedOrderRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "ord-1",
    customer_name: "Budi",
    raw_message: ORDER_MESSAGE,
    parsed_items: [{ title: "Es Teh", quantity: 2, unit_price: 15000 }],
    total: 30000,
    payment_method: "qris",
    status: "pending",
    transaction_id: null,
    created_at: "2026-03-10T05:00:00.000Z",
    ...overrides,
  };
}

beforeEach(() => {
  holder.parseResult = parsedResult();
});

describe("POST /api/assistant/orders — validasi input", () => {
  it("pesan kosong → 400", async () => {
    holder.client = makeMockSupabase([]);
    const res = await POST(orderRequest({ message: "  ", request_id: REQUEST_ID }));
    expect(res.status).toBe(400);
  });

  it("request_id bukan UUID → 400", async () => {
    holder.client = makeMockSupabase([]);
    const res = await POST(orderRequest({ message: ORDER_MESSAGE, request_id: "bukan-uuid" }));
    expect(res.status).toBe(400);
  });
});

describe("POST /api/assistant/orders — alur sukses", () => {
  it("membuat order pending dengan total server-side & business_id dari lookup", async () => {
    const mock = makeMockSupabase([
      businessRow(),
      { data: insertedOrderRow(), error: null },
    ]);
    holder.client = mock;

    const res = await POST(orderRequest());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.order.status).toBe("pending");
    expect(body.order.total).toBe(30000);
    expect(body.simulationMode).toBe(true);

    // insert orders: business_id dari server, total dihitung ulang
    const insert = mock.inserts.find((i) => i.table === "orders");
    expect(insert?.payload?.business_id).toBe("biz-1");
    expect(insert?.payload?.total).toBe(30000);
    expect(insert?.payload?.status).toBe("pending");
    expect(insert?.payload?.request_id).toBe(REQUEST_ID);
    // TIDAK ADA insert ke transactions — konfirmasi adalah langkah terpisah
    expect(mock.inserts.some((i) => i.table === "transactions")).toBe(false);
  });

  it("bukan order (items kosong) → order null + reply, tanpa insert", async () => {
    holder.parseResult = parsedResult({ items: [] });
    const mock = makeMockSupabase([businessRow()]);
    holder.client = mock;

    const res = await POST(orderRequest());
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.order).toBeNull();
    expect(typeof body.reply).toBe("string");
    expect(mock.inserts).toHaveLength(0);
  });

  it("hasil parser tidak lolos validator → order null + alasan", async () => {
    holder.parseResult = parsedResult({
      items: [{ title: "", quantity: -1, unit_price: 0 }],
    });
    const mock = makeMockSupabase([businessRow()]);
    holder.client = mock;

    const res = await POST(orderRequest());
    const body = await res.json();
    expect(body.order).toBeNull();
    expect(body.reply).toContain("belum bisa dipakai");
    expect(mock.inserts).toHaveLength(0);
  });
});

describe("POST /api/assistant/orders — idempotency", () => {
  it("request_id sama (unique violation) → replay order lama", async () => {
    const mock = makeMockSupabase([
      businessRow(),
      {
        data: null,
        error: { code: "23505", message: "duplicate key", details: "RAHASIA" },
      },
      { data: insertedOrderRow(), error: null },
    ]);
    holder.client = mock;

    const res = await POST(orderRequest());
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.replay).toBe(true);
    expect(body.order.id).toBe("ord-1");
  });
});
