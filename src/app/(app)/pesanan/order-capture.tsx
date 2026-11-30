"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CircleAlert, ClipboardList, Loader2, Send, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { AiStatus, AiStatusReason, AiStatusView } from "@/lib/ai/types";
import { formatIDR } from "@/lib/format";

/**
 * Form input pesan customer → POST /api/assistant/orders.
 *
 * - request_id UUID dibuat CLIENT per percobaan dan TETAP sama selama
 *   pesan yang sama dicoba ulang (idempotency — retry tidak menggandakan
 *   order).
 * - Hasil = DRAFT order pending; konversi ke transaksi hanya lewat
 *   tombol Konfirmasi di daftar pesanan (server action).
 * - Status AI ditampilkan jujur (simulation/provider_error/connected).
 */

interface OrderApiResponse {
  ok?: boolean;
  order?: { id: string; total: number; status: string } | null;
  reply?: string;
  replay?: boolean;
  aiStatus?: AiStatus;
  aiStatusReason?: AiStatusReason;
  simulationMode?: boolean;
  error?: string;
}

const AI_STATUS_META: Record<
  AiStatusView,
  { label: string; className: string }
> = {
  connected: { label: "AI Terhubung", className: "text-primary-ink" },
  simulation: { label: "Mode Simulasi", className: "text-amber-800" },
  provider_error: { label: "AI Bermasalah — fallback simulasi", className: "text-expense" },
  unknown: { label: "Status AI belum diverifikasi", className: "text-muted-foreground" },
};

const EXAMPLES = [
  "2 es teh @15rb, 1 nasi goreng per 20rb, bayar qris",
  "Atas nama Budi: 3 paket total 60rb, transfer",
  "Customer Sari: 1 ayam geprek @25rb, 2 es jeruk per 8rb",
];

export function OrderCapture({
  businessName,
  initialAiStatus,
}: {
  businessName: string;
  initialAiStatus: AiStatusView;
}) {
  const router = useRouter();
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "ok" | "warn"; text: string } | null>(null);
  const [aiStatus, setAiStatus] = useState<AiStatusView>(initialAiStatus);
  const requestIdRef = useRef<string | null>(null);

  async function submit(rawText?: string) {
    const text = (rawText ?? message).trim();
    if (!text || sending) return;

    setSending(true);
    setError(null);
    setNotice(null);
    // kunci idempotency: dibuat sekali per draf pesan, dipakai ulang saat retry
    if (!requestIdRef.current) requestIdRef.current = crypto.randomUUID();

    try {
      const response = await fetch("/api/assistant/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: text, request_id: requestIdRef.current }),
      });
      const data = (await response.json()) as OrderApiResponse;

      if (!response.ok || data.error) {
        setError(data.error ?? "Gagal membaca pesan. Coba lagi.");
        return;
      }

      const status: AiStatus =
        data.aiStatus ?? (data.simulationMode ? "simulation" : "connected");
      setAiStatus(status);

      if (data.order) {
        setNotice({
          kind: "ok",
          text:
            (data.replay
              ? "Order ini sudah pernah dibuat — tidak dibuat ulang. "
              : "") +
            `${data.reply ? data.reply + " " : ""}Total ${formatIDR(data.order.total)} menunggu konfirmasi di bawah.`,
        });
        setMessage("");
        requestIdRef.current = null; // draf selesai → kunci baru untuk pesan berikut
        router.refresh();
      } else {
        setNotice({ kind: "warn", text: data.reply ?? "Pesan belum dikenali sebagai order." });
        // requestId SENGAJA dipertahankan: user bisa melengkapi pesan &
        // mencoba lagi — retry dengan pesan BERBEDA memakai request_id
        // yang sama tetap aman karena orders hanya insert sekali per id;
        // bila id sudah terpakai, server me-replay order lama.
      }
    } catch {
      setError("Tidak bisa terhubung ke server. Periksa internetmu, lalu coba lagi.");
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="rounded-2xl border border-line bg-surface p-4 shadow-card sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold">Tempel Pesan Customer</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Untuk {businessName} — AI menyusun draf pesanan, kamu yang konfirmasi.
          </p>
        </div>
        <span
          className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
            aiStatus === "connected"
              ? "bg-primary/10 text-primary-ink"
              : aiStatus === "simulation"
                ? "bg-amber-100 text-amber-900"
                : aiStatus === "provider_error"
                  ? "bg-expense/10 text-expense"
                  : "bg-muted text-muted-foreground"
          }`}
        >
          {AI_STATUS_META[aiStatus].label}
        </span>
      </div>

      <form
        className="mt-4 space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="space-y-1.5">
          <Label htmlFor="order-message">Pesan order customer</Label>
          <Textarea
            id="order-message"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            maxLength={2000}
            rows={5}
            placeholder={'Contoh: "2 es teh @15rb, 1 nasi goreng per 20rb, bayar qris" atau "Atas nama Budi: 3 paket total 60rb"'}
          />
        </div>

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-xl border border-expense/20 bg-expense/5 px-4 py-3 text-sm text-expense"
          >
            <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {notice && (
          <div
            role="status"
            className={`flex items-start gap-2.5 rounded-xl border px-4 py-3 text-sm ${
              notice.kind === "ok"
                ? "border-primary/25 bg-primary/5 text-primary-ink"
                : "border-amber-300/60 bg-amber-50 text-amber-900"
            }`}
          >
            {notice.kind === "ok" ? (
              <ClipboardList className="mt-0.5 h-4 w-4 shrink-0" />
            ) : (
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
            )}
            <span>{notice.text}</span>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" disabled={sending || message.trim().length === 0}>
            {sending ? <Loader2 className="animate-spin" /> : <Send />}
            {sending ? "Membaca…" : "Buat Draf Order"}
          </Button>
          <span className="text-xs text-muted-foreground">
            Simulasi = parser aturan (bukan AI sungguhan); hasil tetap kamu konfirmasi.
          </span>
        </div>
      </form>

      {/* contoh cepat */}
      <div className="mt-4 flex flex-wrap gap-2" aria-label="Contoh pesan order">
        {EXAMPLES.map((p) => (
          <button
            key={p}
            type="button"
            disabled={sending}
            onClick={() => {
              setMessage(p);
              void submit(p);
            }}
            className="rounded-full border border-line bg-background px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary-ink"
          >
            {p}
          </button>
        ))}
      </div>
    </section>
  );
}
