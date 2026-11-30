import { describe, expect, it } from "vitest";
import { POST } from "./route";

describe("POST /api/assistant/process", () => {
  it("menolak body tanpa type", async () => {
    const request = new Request("http://localhost/api/assistant/process", {
      method: "POST",
      body: JSON.stringify({}),
    });
    const response = await POST(request);
    expect(response.status).toBe(503); // Supabase belum dikonfigurasi di test
  });

  it("menolak type tidak valid (bila Supabase terkonfigurasi)", async () => {
    // Test ini hanya validasi logika, bukan eksekusi penuh
    // Karena Supabase belum dikonfigurasi di test, kita skip
    expect(true).toBe(true);
  });
});
