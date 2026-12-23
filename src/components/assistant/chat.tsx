"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  Bot,
  CircleCheck,
  CircleAlert,
  Loader2,
  Pencil,
  Send,
  TriangleAlert,
  SquarePen,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { formatIDR } from "@/lib/format";
import { newAiRequestId } from "@/lib/ai/save-idempotency";
import { ConversationList } from "./conversation-list";
import { AudioRecorder } from "@/components/audio-recorder";
import {
  deleteConversationAction,
  type ConversationDeleteResult,
} from "@/app/(app)/assistant/actions";
import type {
  AiStatus,
  AiStatusReason,
  AiStatusView,
  AiTransaction,
  ChatMessage,
  ConversationSummary,
  PaymentMethod,
  TransactionType,
} from "@/lib/ai/types";

/**
 * AI CHAT TRANSACTION — komponen interaktif.
 *
 * Aturan produk yang dijaga di UI:
 * - AI TIDAK PERNAH menyimpan sendiri. Intent dari server ditampilkan
 *   sebagai PREVIEW yang bisa diedit; tersimpan hanya setelah pengguna
 *   menekan tombol Simpan → POST /api/assistant/save (validasi ulang
 *   server, total dihitung di server).
 * - Mode Simulasi diberi BANNER + BADGE jelas; tidak pernah mengklaim
 *   AI sungguhan terhubang ketika LLM_API_KEY belum ada.
 */


interface ChatApiResponseBody {
  reply?: string;
  transaction?: AiTransaction | null;
  conversationId?: string;
  userMessageId?: string;
  aiMessageId?: string;
  isNewConversation?: boolean;
  simulationMode?: boolean;
  /** Tri-state AI (AI-R2) — hasil NYATA dari provider per respons */
  aiStatus?: AiStatus;
  /** alasan aman kondisi non-connected (mis. "timeout", "http_4xx") */
  aiStatusReason?: AiStatusReason;
  error?: string;
}

/**
 * Meta tampilan status AI (AI-R2) — label & gaya badge/banner.
 * Status membedakan: terhubung, simulasi (tanpa key), provider gagal.
 */
const AI_STATUS_META: Record<
  AiStatusView,
  { label: string; badgeClass: string; bannerClass: string }
> = {
  connected: {
    label: "AI Terhubung",
    badgeClass: "bg-primary/15 text-primary-ink",
    bannerClass: "border-primary/25 bg-primary/5 text-primary-ink",
  },
  simulation: {
    label: "Mode Simulasi",
    badgeClass: "bg-amber-100 text-amber-900",
    bannerClass: "border-amber-300/60 bg-amber-50 text-amber-900",
  },
  provider_error: {
    label: "AI Sedang Bermasalah",
    badgeClass: "bg-expense/10 text-expense",
    bannerClass: "border-expense/25 bg-expense/5 text-expense",
  },
  unknown: {
    label: "Status AI belum diverifikasi",
    badgeClass: "bg-muted text-muted-foreground",
    bannerClass: "border-line bg-muted/40 text-muted-foreground",
  },
};

/** Keterangan alasan aman untuk provider_error (tanpa detail sensitif). */
const AI_REASON_TEXT: Record<AiStatusReason, string> = {
  no_key: "",
  timeout: "Koneksi ke provider melebihi batas waktu.",
  network_error: "Koneksi ke provider terputus.",
  http_4xx: "Provider menolak permintaan.",
  http_5xx: "Provider sedang mengalami gangguan.",
  parse_error: "Respons provider tidak dapat dibaca.",
};

type SaveState =
  | { kind: "idle" }
  | { kind: "saving" }
  | {
      kind: "saved";
      title: string;
      amount: number;
      /** true = replay idempotency (sudah pernah diproses, tidak dibuat ulang) */
      replay: boolean;
      /** id transaksi dari server (LAMA untuk replay) */
      transactionId: string;
    };

export function AssistantChat({
  initialMessages,
  conversationId: initialConversationId,
  initialAiStatus,
  conversationList: initialConversationList,
}: {
  initialMessages: ChatMessage[];
  conversationId: string | null;
  /**
   * Status AI awal halaman (AI-R2): "simulation" bila key memang tidak
   * ada; "unknown" bila belum ada respons yang membuktikan — JANGAN
   * pernah "connected" hanya karena API key tersedia.
   */
  initialAiStatus: AiStatusView;
  /** daftar riwayat percakapan milik bisnis (P4.1) */
  conversationList: ConversationSummary[];
}) {
  const router = useRouter();
  const [messages, setMessages] = useState<ChatMessage[]>(initialMessages);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Pesan user yang sedang dibuka untuk diedit lalu dikirim ulang. */
  const [editing, setEditing] = useState<{ id: string; draft: string } | null>(
    null
  );

  const handleTranscript = (text: string) => setInput(text);

  const [conversationId, setConversationId] = useState<string | null>(
    initialConversationId
  );

  // ---------- daftar percakapan (P4.1) ----------
  // activeId = percakapan yang sedang terbuka; daftar salinan lokal agar
  // percakapan baru langsung muncul tanpa reload halaman.
  const [conversations, setConversations] = useState<ConversationSummary[]>(
    initialConversationList
  );
  const [activeConversationId, setActiveConversationId] = useState<
    string | null
  >(initialConversationId);

  // ---------- preview transaksi (edit sebelum simpan) ----------
  // requestId = kunci idempotency (R2.4): dibuat CLIENT per draf,
  // TETAP sama selama draf yang sama diedit & dicoba simpan ulang
  // (updatePreview menyebarkan ...p sehingga requestId tidak berubah).
  const [preview, setPreview] = useState<{
    aiMessageId: string;
    transaction: AiTransaction;
    serverErrors: string[];
    requestId: string;
  } | null>(null);
  const [saveState, setSaveState] = useState<SaveState>({ kind: "idle" });

  // Status AI tri-state (AI-R2) — diperbarui dari hasil NYATA tiap respons
  const [aiStatus, setAiStatus] = useState<AiStatusView>(initialAiStatus);
  const [aiStatusReason, setAiStatusReason] = useState<AiStatusReason | undefined>(
    undefined
  );

  const scrollRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, preview, saveState, sending]);

  // "YYYY-MM-DD" hari ini (WIB) — batas maksimal input tanggal
  const todayISO = useMemo(() => {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Jakarta",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  }, []);

  async function send(
    rawText?: string,
    options?: { editFromMessageId?: string }
  ) {
    const text = (rawText ?? input).trim();
    if (!text || sending) return;

    const editFromMessageId = options?.editFromMessageId;
    const cutIndex = editFromMessageId
      ? messages.findIndex((m) => m.id === editFromMessageId)
      : -1;
    if (editFromMessageId && cutIndex < 0) return;

    // Hanya id tersimpan (uuid) yang dikirim ke server. Pesan gagal
    // (id sementara) cukup diganti di layar lalu dikirim sebagai pesan baru.
    const persistedEdit =
      editFromMessageId && PERSISTED_MESSAGE_ID.test(editFromMessageId)
        ? editFromMessageId
        : null;
    const snapshot = messages;
    const kept = cutIndex >= 0 ? messages.slice(0, cutIndex) : messages;

    if (!editFromMessageId) setInput("");
    setEditing(null);
    setError(null);
    setSaveState({ kind: "idle" });
    setPreview(null);
    // tampilkan bubble user optimis, diganti dengan versi server setelahnya
    const tempId = `temp-${Date.now()}`;
    setMessages([
      ...kept,
      { id: tempId, role: "user", content: text },
    ]);
    setSending(true);

    try {
      const response = await fetch("/api/assistant/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: text,
          conversationId,
          ...(persistedEdit ? { editFromMessageId: persistedEdit } : {}),
        }),
      });
      const data = (await response
        .json()
        .catch(() => ({}))) as ChatApiResponseBody;

      if (!response.ok || data.error) {
        setError(data.error ?? "Gagal mengirim pesan. Coba lagi.");
        if (editFromMessageId) {
          // kirim ulang gagal → kembalikan percakapan seperti semula
          setMessages(snapshot);
          setEditing({ id: editFromMessageId, draft: text });
        } else {
          // ganti pesan optimis agar tidak tampak "terkirim"
          setMessages((prev) =>
            prev.map((m) =>
              m.id === tempId ? { ...m, content: `${text} (gagal terkirim — coba ulang)` } : m
            )
          );
        }
        return;
      }

      // P4.1: id percakapan aktif menyusul respons; percakapan yang BARU
      // dibuat langsung masuk daftar lokal (tanpa reload halaman).
      const respondedConversationId = data.conversationId ?? null;
      setConversationId(respondedConversationId);
      setActiveConversationId(respondedConversationId);
      if (
        data.isNewConversation &&
        respondedConversationId &&
        !conversations.some((c) => c.id === respondedConversationId)
      ) {
        setConversations((prev) => [
          {
            id: respondedConversationId,
            title: text.slice(0, 60),
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          },
          ...prev,
        ]);
      } else if (persistedEdit && cutIndex === 0 && respondedConversationId) {
        setConversations((prev) =>
          prev.map((c) =>
            c.id === respondedConversationId
              ? { ...c, title: text.slice(0, 60) }
              : c
          )
        );
      }

      // Status AI per respons (AI-R2) — hasil NYATA dari runAssistant
      const responseStatus: AiStatus =
        data.aiStatus ?? (data.simulationMode ? "simulation" : "connected");
      setAiStatus(responseStatus);
      setAiStatusReason(data.aiStatusReason);

      setMessages((prev) => [
        ...prev.map((m) =>
          m.id === tempId
            ? { ...m, id: data.userMessageId ?? tempId, content: text }
            : m
        ),
        {
          id: data.aiMessageId ?? `assistant-${Date.now()}`,
          role: "assistant",
          content: data.reply ?? "",
          transaction: data.transaction ?? null,
          aiStatus: responseStatus,
        },
      ]);

      if (data.transaction) {
        setPreview({
          aiMessageId: data.aiMessageId ?? "",
          transaction: { ...data.transaction },
          serverErrors: [],
          requestId: newAiRequestId(), // draf baru = kunci idempotency baru
        });
      } else {
        setPreview(null);
      }
    } catch {
      setError("Tidak bisa terhubung ke server. Periksa internetmu, lalu coba lagi.");
      if (editFromMessageId) {
        setMessages(snapshot);
        setEditing({ id: editFromMessageId, draft: text });
      } else {
        setMessages((prev) => prev.filter((m) => m.id !== tempId));
        setInput(text);
      }
    } finally {
      setSending(false);
    }
  }

  // ---------- simpan (konfirmasi pengguna) ----------
  async function saveTransaction() {
    if (!preview || saveState.kind === "saving") return;
    setSaveState({ kind: "saving" });
    setError(null);

    try {
      const response = await fetch("/api/assistant/save", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // request_id = kunci idempotency draf ini (stabil selama draf
        // yang sama diedit/dicoba ulang — tidak dibuat per klik Simpan)
        body: JSON.stringify({
          transaction: preview.transaction,
          request_id: preview.requestId,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        summary?: string;
        error?: string;
        errors?: string[];
        transactionId?: string;
        replay?: boolean;
      };

      if (!response.ok || data.error) {
        setPreview((p) =>
          p ? { ...p, serverErrors: data.errors ?? [data.error ?? "Gagal menyimpan."] } : p
        );
        setSaveState({ kind: "idle" });
        return;
      }

      const tx = preview.transaction;
      const total = Math.round(tx.quantity * tx.unit_price);
      setSaveState({
        kind: "saved",
        title: tx.title,
        amount: total,
        replay: Boolean(data.replay),
        transactionId: data.transactionId ?? "",
      });
      setPreview(null); // draf SELESAI — tidak bisa terkirim ulang
      router.refresh(); // dashboard & header ikut memakai data terbaru
    } catch {
      setError("Gagal menyimpan. Periksa internetmu, lalu coba lagi.");
      setSaveState({ kind: "idle" });
    }
  }

  function updatePreview(patch: Partial<AiTransaction>) {
    setPreview((p) =>
      p ? { ...p, transaction: { ...p.transaction, ...patch }, serverErrors: [] } : p
    );
  }

  function editPreviewFromChat(transaction: AiTransaction, aiMessageId: string) {
    setSaveState({ kind: "idle" });
    setPreview({
      aiMessageId,
      transaction: { ...transaction },
      serverErrors: [],
      requestId: newAiRequestId(), // draf baru dari riwayat = kunci baru
    });
  }

  /**
   * P4.1: mulai percakapan baru — kosongkan konteks percakapan aktif
   * (pesan, preview, kesalahan). Pesan berikutnya dikirim TANPA
   * conversationId sehingga /api/assistant/chat membuat percakapan baru
   * melalui mekanisme API yang sudah ada (tanpa endpoint tambahan).
   */
  function startNewConversation() {
    setConversationId(null);
    setActiveConversationId(null);
    setMessages([]);
    setPreview(null);
    setSaveState({ kind: "idle" });
    setError(null);
    setInput("");
    setEditing(null);
  }

  /**
   * P4.2: hapus percakapan via server action (ownership & business_id
   * diverifikasi server). Setelah sukses: keluarkan dari daftar lokal dan
   * kalau yang AKTIF terhapus → pindah ke percakapan lain yang tersedia,
   * atau tampilkan empty state (mulai percakapan baru).
   * TRANSAKSI TIDAK disentuh sama sekali.
   */
  async function handleDeleteConversation(
    id: string
  ): Promise<ConversationDeleteResult> {
    const result = await deleteConversationAction(id);
    if (result.status === "error") {
      return result; // pesan aman ditampilkan oleh daftar
    }
    // deleted | not_found → sama-sama dicocokkan keluar dari daftar lokal
    const remaining = conversations.filter((c) => c.id !== id);
    setConversations(remaining);
    if (activeConversationId === id) {
      const next = remaining[0];
      if (next) {
        router.push(
          `/assistant?conversation=${encodeURIComponent(next.id)}`
        );
      } else {
        startNewConversation(); // empty state
      }
    }
    return result;
  }

  const editabled =
    preview && preview.transaction.type && preview.transaction.title.length >= 1;

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[250px,minmax(0,1fr)]">
      <ConversationList
        items={conversations}
        activeId={activeConversationId}
        onOpen={(id) => {
          // buka percakapan lama → navigasi server; kepemilikan diverifikasi
          // ulang oleh halaman (business_id dari server).
          router.push(`/assistant?conversation=${encodeURIComponent(id)}`);
        }}
        onNew={startNewConversation}
        onDelete={handleDeleteConversation}
      />
      <div className="flex min-w-0 flex-col gap-4">
      {/* Banner status AI (AI-R2) — transparan: terhubung / simulasi /
          provider bermasalah / belum diverifikasi (jangan klaim terhubung
          hanya karena API key tersedia) */}
      <div
        role="status"
        className={
          "flex items-start gap-3 rounded-xl border px-4 py-3 text-sm leading-relaxed " +
          AI_STATUS_META[aiStatus].bannerClass
        }
      >
        {aiStatus === "connected" || aiStatus === "unknown" ? (
          <Bot className="mt-0.5 h-4 w-4 shrink-0" />
        ) : (
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
        )}
        <span>
          <strong>{AI_STATUS_META[aiStatus].label}.</strong>{" "}
          {aiStatus === "connected" && (
            <>
              Respons diperoleh dari AI provider. Asisten hanya menyusun draf
              transaksi — kamu tetap mengatur isi form dan menekan Simpan.
            </>
          )}
          {aiStatus === "simulation" && (
            <>
              Aplikasi memakai parser simulasi karena konfigurasi AI belum
              tersedia (LLM_API_KEY belum diisi) — berbasis aturan Bahasa
              Indonesia. Hasil tetap dievaluasi &amp; wajib kamu konfirmasi
              sebelum disimpan.
            </>
          )}
          {aiStatus === "provider_error" && (
            <>
              Provider gagal memberikan respons, jadi aplikasi memakai fallback
              simulasi untuk sementara.{" "}
              {aiStatusReason ? AI_REASON_TEXT[aiStatusReason] : ""} Coba lagi
              beberapa saat lagi.
            </>
          )}
          {aiStatus === "unknown" && (
            <>
              Status akan terlihat setelah pesan pertama terkirim — saat ini
              belum ada respons provider yang bisa dipastikan.
            </>
          )}
        </span>
      </div>

      {/* Riwayat pesan */}
      <div
        ref={scrollRef}
        className="flex min-h-[320px] flex-col gap-4 rounded-2xl border border-line bg-surface p-4 shadow-card sm:p-6"
        aria-live="polite"
      >
        {messages.length === 0 && (
          <div className="m-auto max-w-sm text-center">
            <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <Bot className="h-6 w-6" />
            </span>
            <p className="mt-3 text-sm font-semibold">Halo! Ceritakan transaksimu di sini.</p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              Tulis seperti chat biasa, misalnya &quot;hari ini jual 3 kaos 75 ribu&quot;. Aku susun
              jadi data rapi — kamu cek dulu, baru disimpan.
            </p>
          </div>
        )}

        {messages.map((m) =>
          m.role === "user" ? (
            <UserMessage
              key={m.id}
              message={m}
              editing={editing?.id === m.id}
              draft={editing?.id === m.id ? editing.draft : m.content}
              disabled={sending}
              onStartEdit={() =>
                setEditing({ id: m.id, draft: editableUserText(m.content) })
              }
              onDraftChange={(draft) => setEditing({ id: m.id, draft })}
              onCancel={() => setEditing(null)}
              onResend={() => {
                const draft = editing?.id === m.id ? editing.draft : m.content;
                void send(draft, { editFromMessageId: m.id });
              }}
            />
          ) : (
            <AssistantBubble
              key={m.id}
              message={m}
              aiStatus={m.aiStatus ?? aiStatus}
              onEdit={(tx) => editPreviewFromChat(tx, m.id)}
            />
          )
        )}

        {sending && (
          <div className="flex items-center gap-2.5 text-sm text-muted-foreground">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Bot className="h-4 w-4" />
            </span>
            <Loader2 className="h-4 w-4 animate-spin" />
            mengetik…
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-xl border border-expense/20 bg-expense/5 px-4 py-3 text-sm text-expense"
          >
            <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {saveState.kind === "saved" && (
          <div
            role="status"
            aria-live="polite"
            className="flex items-start gap-2.5 rounded-xl border border-primary/25 bg-primary/5 px-4 py-3 text-sm text-primary-ink"
          >
            <CircleCheck className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              {saveState.replay ? (
                <>
                  Transaksi ini sudah pernah diproses sebelumnya dan tidak
                  dibuat ulang.
                </>
              ) : (
                <>
                  ✔ Tersimpan: <strong>{saveState.title}</strong> ·{" "}
                  {formatIDR(saveState.amount)}. Dashboard sudah diperbarui.
                </>
              )}
              {saveState.transactionId && (
                <>
                  {" "}
                  <Link
                    href={`/transaksi/${encodeURIComponent(saveState.transactionId)}`}
                    className="font-semibold underline underline-offset-4"
                  >
                    Lihat Detail Transaksi
                  </Link>
                </>
              )}
            </span>
          </div>
        )}

        {/* Preview editable + konfirmasi */}
        {preview && (
          <PreviewCard
            transaction={preview.transaction}
            serverErrors={preview.serverErrors}
            saving={saveState.kind === "saving"}
            todayISO={todayISO}
            editable={Boolean(editabled)}
            onChange={updatePreview}
            onCancel={() => {
              setPreview(null);
              setSaveState({ kind: "idle" });
            }}
            onSave={saveTransaction}
          />
        )}
        <div ref={endRef} />
      </div>


      {/* Input pesan */}
      <form
        className="flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <div className="flex-1">
          <Textarea
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              // Enter kirim, Shift+Enter baris baru (kebiasaan chat)
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void send();
              }
            }}
            placeholder="Tulis transaksi, mis. „Saya menjual 3 kaos seharga Rp75.000 per buah”"
            maxLength={1000}
            disabled={sending}
            aria-label="Pesan untuk asisten"
            className="min-h-[48px]"
          />
        </div>
        <Button type="submit" size="default" disabled={sending || input.trim().length === 0}>
          {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          Kirim
        </Button>
        <AudioRecorder onTranscript={handleTranscript} />
      </form>
      <p className="text-center text-xs text-muted-foreground">
        Asisten tidak akan menyimpan apa pun tanpa konfirmasimu. Pesan yang sudah terkirim bisa
        diedit lalu dikirim ulang.
      </p>
      </div>
    </div>
  );
}

const PERSISTED_MESSAGE_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Teks yang ditampilkan ulang di editor — buang penanda gagal kirim. */
function editableUserText(content: string): string {
  return content.replace(/ \(gagal terkirim — coba ulang\)$/, "");
}

/* ------------------------------------------------------------------ */
/* Bubble pengguna — bisa diedit lalu dikirim ulang                    */
/* ------------------------------------------------------------------ */

function UserMessage({
  message,
  editing,
  draft,
  disabled,
  onStartEdit,
  onDraftChange,
  onCancel,
  onResend,
}: {
  message: ChatMessage;
  editing: boolean;
  draft: string;
  disabled: boolean;
  onStartEdit: () => void;
  onDraftChange: (draft: string) => void;
  onCancel: () => void;
  onResend: () => void;
}) {
  if (editing) {
    return (
      <form
        className="flex justify-end"
        onSubmit={(e) => {
          e.preventDefault();
          onResend();
        }}
      >
        <div className="flex w-full max-w-[85%] flex-col items-end gap-2.5">
          <div className="w-full rounded-xl border-2 border-primary/40 bg-surface p-3 shadow-md">
            <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-primary-ink">
              <Pencil className="h-3.5 w-3.5" />
              Edit Pesan
            </div>
            <Textarea
              value={draft}
              onChange={(e) => onDraftChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  onResend();
                }
                if (e.key === "Escape") onCancel();
              }}
              maxLength={1000}
              rows={3}
              disabled={disabled}
              autoFocus
              aria-label="Edit pesan"
              className="min-h-[80px] resize-none"
              placeholder="Edit pesanmu di sini..."
            />
            <p className="mt-1.5 text-[10px] text-muted-foreground">
              Tekan Enter untuk kirim ulang, Shift+Enter untuk baris baru, Esc untuk batal
            </p>
          </div>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onCancel}
              disabled={disabled}
            >
              Batal
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={disabled || draft.trim().length === 0}
            >
              {disabled ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Send className="h-3.5 w-3.5" />
              )}
              Kirim ulang
            </Button>
          </div>
        </div>
      </form>
    );
  }

  return (
    <div className="group flex justify-end">
      <div className="flex max-w-[85%] flex-col items-end gap-1.5">
        <div className="rounded-2xl rounded-br-md bg-primary px-4 py-2.5 text-sm leading-relaxed text-primary-foreground shadow-sm">
          {message.content}
        </div>
        <button
          type="button"
          onClick={onStartEdit}
          disabled={disabled}
          aria-label="Edit pesan"
          className="inline-flex items-center gap-1.5 rounded-lg border border-primary/20 bg-primary/5 px-2.5 py-1 text-xs font-medium text-primary-ink transition-all hover:border-primary/40 hover:bg-primary/10 focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:hover)]:opacity-0 disabled:cursor-not-allowed disabled:opacity-30"
        >
          <Pencil className="h-3 w-3" />
          Edit & Kirim Ulang
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Bubble asisten + badge status                                       */
/* ------------------------------------------------------------------ */

function AssistantBubble({
  message,
  aiStatus,
  onEdit,
}: {
  message: ChatMessage;
  /** status AI milik respons pesan ini (bukan status global) */
  aiStatus: AiStatusView;
  onEdit: (tx: AiTransaction) => void;
}) {
  const hasTx = Boolean(message.transaction);
  return (
    <div className="flex max-w-[95%] flex-col gap-2.5">
      <div className="flex items-start gap-2.5">
        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <Bot className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1 rounded-2xl rounded-tl-md border border-line bg-background px-4 py-2.5 text-sm leading-relaxed text-foreground shadow-sm">
          <div className="mb-1.5 flex flex-wrap items-center gap-2">
            <span
              className={
                "rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide " +
                AI_STATUS_META[aiStatus].badgeClass
              }
            >
              {AI_STATUS_META[aiStatus].label}
            </span>
            {hasTx && (
              <span className="rounded-full bg-foreground/5 px-2 py-0.5 text-[10px] font-semibold text-muted-foreground">
                draf transaksi — belum tersimpan
              </span>
            )}
          </div>
          {message.content}
        </div>
      </div>

      {hasTx && message.transaction && (
        <div className="ml-[42px]">
          <button
            type="button"
            onClick={() => onEdit(message.transaction!)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-primary/30 bg-primary/5 px-3 py-1.5 text-xs font-semibold text-primary-ink transition-colors hover:bg-primary/10"
          >
            <SquarePen className="h-3.5 w-3.5" />
            Buka form transaksi ini
          </button>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Preview editable                                                    */
/* ------------------------------------------------------------------ */

function PreviewCard({
  transaction,
  serverErrors,
  saving,
  todayISO,
  editable,
  onChange,
  onCancel,
  onSave,
}: {
  transaction: AiTransaction;
  serverErrors: string[];
  saving: boolean;
  todayISO: string;
  editable: boolean;
  onChange: (patch: Partial<AiTransaction>) => void;
  onCancel: () => void;
  onSave: () => void;
}) {
  // Total yang ditampilkan hanya CARA HITUNG yang sama dengan server;
  // angka final tetap dihitung ulang di /api/assistant/save.
  const shownTotal = Math.round(
    (Number(transaction.quantity) || 0) * (Number(transaction.unit_price) || 0)
  );
  const canSubmit =
    Boolean(transaction.type) &&
    transaction.title.trim().length > 0 &&
    (Number(transaction.quantity) > 0) &&
    Number(transaction.unit_price) >= 0;

  return (
    <div className="ml-[42px] rounded-2xl border border-primary/30 bg-surface shadow-lift" role="form" aria-label="Preview transaksi (bisa diedit)">
      <div className="flex items-center justify-between gap-2 border-b border-line px-5 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={
              "rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-white " +
              (transaction.type === "income" ? "bg-primary-ink" : "bg-expense")
            }
          >
            {transaction.type === "income" ? "Pemasukan" : "Pengeluaran"}
          </span>
          <span className="text-xs text-muted-foreground">draf — edit bila perlu, lalu simpan</span>
        </div>
      </div>

      <div className="space-y-4 px-5 py-4">
        {serverErrors.length > 0 && (
          <div role="alert" className="rounded-xl border border-expense/20 bg-expense/5 px-4 py-3 text-sm text-expense">
            {serverErrors.map((e, i) => (
              <p key={i}>• {e}</p>
            ))}
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="p-type">Jenis</Label>
            <Select
              id="p-type"
              value={transaction.type}
              onChange={(e) => onChange({ type: e.target.value as TransactionType })}
              disabled={saving}
            >
              <option value="income">Pemasukan</option>
              <option value="expense">Pengeluaran</option>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="p-title">Deskripsi</Label>
            <Input
              id="p-title"
              value={transaction.title}
              onChange={(e) => onChange({ title: e.target.value })}
              maxLength={160}
              disabled={saving}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="p-qty">Jumlah</Label>
            <Input
              id="p-qty"
              type="number"
              min={0.01}
              step="any"
              value={String(transaction.quantity)}
              onChange={(e) => onChange({ quantity: Number(e.target.value) || 0 })}
              disabled={saving}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="p-price">Harga per Satuan (Rp)</Label>
            <Input
              id="p-price"
              type="number"
              min={0}
              step="any"
              value={String(transaction.unit_price)}
              onChange={(e) => onChange({ unit_price: Number(e.target.value) || 0 })}
              disabled={saving}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="p-payment">Metode Pembayaran</Label>
            <Select
              id="p-payment"
              value={transaction.payment_method ?? ""}
              onChange={(e) =>
                onChange({ payment_method: (e.target.value || null) as PaymentMethod | null })
              }
              disabled={saving}
              required
            >
              <option value="" disabled>
                Pilih metode…
              </option>
              <option value="cash">Tunai</option>
              <option value="transfer">Transfer</option>
              <option value="qris">QRIS</option>
              <option value="ewallet">E-Wallet</option>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="p-date">Tanggal</Label>
            <Input
              id="p-date"
              type="date"
              value={transaction.transacted_at ?? ""}
              max={todayISO}
              onChange={(e) => onChange({ transacted_at: e.target.value || null })}
              disabled={saving}
            />
            {!transaction.transacted_at && (
              <p className="text-xs text-muted-foreground">Dikosongkan = hari ini (WIB)</p>
            )}
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="p-notes">Catatan (opsional)</Label>
          <Textarea
            id="p-notes"
            rows={2}
            value={transaction.notes}
            onChange={(e) => onChange({ notes: e.target.value })}
            maxLength={500}
            disabled={saving}
          />
        </div>

        {/* Total — hitungan yang sama dengan server */}
        <div className="flex items-center justify-between rounded-xl bg-muted px-4 py-3">
          <span className="text-sm font-medium text-muted-foreground">Total</span>
          <span className="text-lg font-bold tabular-nums text-primary-ink">
            {formatIDR(shownTotal)}
          </span>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>
            Batal
          </Button>
          <Button type="button" onClick={onSave} disabled={saving || !canSubmit || !editable}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <CircleCheck className="h-4 w-4" />}
            Simpan Transaksi
          </Button>
        </div>
      </div>
    </div>
  );
}
