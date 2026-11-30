import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { recoverFailedGeneration, runAssistant } from "./llm";
import { createToolkit, rangeFromArgs, sanitizeSearch, TOOL_SPECS, type AssistantToolkit } from "./tools";

describe("sanitizeSearch", () => {
  it("membuang karakter khusus ilike/PostgREST dan memangkas panjang", () => {
    expect(sanitizeSearch("kopi%,(x)_*\"'")).toBe("kopi x");
    expect(sanitizeSearch("a".repeat(200))).toHaveLength(60);
    expect(sanitizeSearch(undefined)).toBe("");
  });
});

describe("rangeFromArgs", () => {
  it("today/yesterday → satu hari; from/to valid → kustom; ngawur → 30 hari", () => {
    const t = rangeFromArgs({ period: "today" });
    expect(t.fromDay).toBe(t.toDay);
    const y = rangeFromArgs({ period: "yesterday" });
    expect(y.fromDay).toBe(y.toDay);
    expect(y.fromDay < t.fromDay).toBe(true);
    expect(rangeFromArgs({ from: "2026-03-01", to: "2026-03-05" })).toMatchObject({ key: "custom" });
    expect(rangeFromArgs({ period: "ngawur" }).key).toBe("30d");
  });

  it("minggu ini = Senin s.d. hari ini; minggu lalu = Senin–Minggu pekan sebelumnya", () => {
    const dayOfWeek = (iso: string) => new Date(`${iso}T12:00:00+07:00`).getUTCDay();
    const now = rangeFromArgs({ period: "this-week" });
    expect(dayOfWeek(now.fromDay)).toBe(1); // Senin
    expect(now.fromDay <= now.toDay).toBe(true);

    const last = rangeFromArgs({ period: "last-week" });
    expect(dayOfWeek(last.fromDay)).toBe(1); // Senin
    expect(dayOfWeek(last.toDay)).toBe(0); // Minggu
    const spanDays = (new Date(last.toDay).getTime() - new Date(last.fromDay).getTime()) / 86_400_000;
    expect(spanDays).toBe(6);
    expect(last.toDay < now.fromDay).toBe(true); // berakhir tepat sebelum pekan ini
  });
});

describe("createToolkit.execute", () => {
  const fakeClient = {} as SupabaseClient;

  it("spesifikasi hanya tool BACA & tak ada argumen business_id", () => {
    expect(TOOL_SPECS.map((s) => s.function.name).sort()).toEqual([
      "get_business_overview",
      "get_sales_summary",
      "list_transactions",
      "search_products",
    ]);
    expect(JSON.stringify(TOOL_SPECS)).not.toContain("business_id");
  });

  it("tool tidak dikenal → error aman (tanpa menyentuh database)", async () => {
    const kit = createToolkit(fakeClient, "biz-1");
    const res = (await kit.execute("hapus_semua", {})) as { error?: string };
    expect(res.error).toContain("tidak dikenal");
  });
});

describe("recoverFailedGeneration", () => {
  const wrap = (failed: string) =>
    JSON.stringify({ error: { code: "tool_use_failed", failed_generation: failed } });

  it("mengambil arguments dari tool call 'json'", () => {
    const out = recoverFailedGeneration(
      wrap('{"name":"json","arguments":{"reply":"Halo","action_type":"none","transaction":null}}')
    );
    expect(JSON.parse(out as string)).toMatchObject({ reply: "Halo", action_type: "none" });
  });
  it("kode error lain / bentuk tak dikenal → null", () => {
    expect(recoverFailedGeneration(JSON.stringify({ error: { code: "rate_limit_exceeded" } }))).toBeNull();
    expect(recoverFailedGeneration(wrap("bukan json"))).toBeNull();
    expect(recoverFailedGeneration("")).toBeNull();
  });
});

describe("runAssistant — tool calling", () => {
  beforeEach(() => {
    vi.stubEnv("LLM_API_KEY", "test-key");
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  const toolMessage = {
    ok: true,
    status: 200,
    json: async () => ({
      choices: [
        {
          message: {
            content: null,
            tool_calls: [
              { id: "c1", function: { name: "get_sales_summary", arguments: '{"period":"today"}' } },
              { id: "c2", function: { name: "tidak_ada", arguments: "{bukan json" } },
            ],
          },
        },
      ],
    }),
  };
  const finalMessage = {
    ok: true,
    status: 200,
    json: async () => ({
      choices: [{ message: { content: '{"reply":"Omzet hari ini Rp100.000","action_type":"none","transaction":null}' } }],
    }),
  };

  it("menjalankan tool, mengirim hasilnya, lalu memakai jawaban akhir (putaran lanjutan tanpa tools)", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(toolMessage as Response)
      .mockResolvedValueOnce(finalMessage as Response);
    const execute = vi.fn(async (name: string) => ({ ran: name }));
    const toolkit: AssistantToolkit = { specs: TOOL_SPECS, execute, catalog: async () => "Kopi=Rp18000" };

    const res = await runAssistant([{ role: "user", content: "omzet hari ini?" }], "Toko", toolkit);

    expect(res.status).toBe("connected");
    expect(res.parsed.reply).toContain("Rp100.000");
    // tool dipanggil; argumen rusak → {} (tidak melempar)
    expect(execute).toHaveBeenCalledTimes(2);
    expect(execute).toHaveBeenNthCalledWith(1, "get_sales_summary", { period: "today" });
    expect(execute).toHaveBeenNthCalledWith(2, "tidak_ada", {});

    const first = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    const second = JSON.parse(String(fetchMock.mock.calls[1][1]?.body));
    expect(first.tools).toHaveLength(4);
    expect(first.messages[0].content).toContain("Kopi=Rp18000"); // katalog di prompt
    expect(second.tools).toBeUndefined(); // lanjutan tanpa tools
    expect(second.messages.map((m: { role: string }) => m.role)).toEqual([
      "system",
      "user",
      "assistant",
      "tool",
      "tool",
    ]);
  });

  it("pertanyaan data → tool_choice 'required'; kalimat pencatatan → 'auto'", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(finalMessage as Response);
    const toolkit: AssistantToolkit = { specs: TOOL_SPECS, execute: async () => ({}) };

    await runAssistant([{ role: "user", content: "rekap minggu ini" }], "Toko", toolkit);
    await runAssistant([{ role: "user", content: "gw baru jual 2 kopi susu 18rb tunai" }], "Toko", toolkit);

    const bodyOf = (i: number) => JSON.parse(String(fetchMock.mock.calls[i][1]?.body));
    expect(bodyOf(0).tool_choice).toBe("required");
    expect(bodyOf(1).tool_choice).toBe("auto");
  });

  it("tanpa toolkit perilaku lama: tidak ada tools di permintaan", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(finalMessage as Response);
    await runAssistant([{ role: "user", content: "halo" }], "Toko");
    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(body.tools).toBeUndefined();
  });

  it("400 tool_use_failed pada panggilan pertama dipulihkan dari failed_generation", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: false,
      status: 400,
      text: async () =>
        JSON.stringify({
          error: {
            code: "tool_use_failed",
            failed_generation:
              '{"name":"json","arguments":{"reply":"Halo juga","action_type":"none","transaction":null}}',
          },
        }),
    } as unknown as Response);
    const toolkit: AssistantToolkit = { specs: TOOL_SPECS, execute: async () => ({}) };
    const res = await runAssistant([{ role: "user", content: "halo" }], "Toko", toolkit);
    expect(res.status).toBe("connected");
    expect(res.parsed.reply).toBe("Halo juga");
  });
});
