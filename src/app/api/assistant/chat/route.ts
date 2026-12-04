import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { runAssistant } from "@/lib/ai/llm";
import { createToolkit } from "@/lib/ai/tools";
import { buildPreviewReply } from "@/lib/ai/reply";
import { findUngroundedAmounts } from "@/lib/ai/grounding";
import { validateTransaction } from "@/lib/ai/validate";
import { checkRateLimit, rateLimitMessage } from "@/lib/rate-limit";
import { logAppError, logDbError } from "@/lib/server-log";
import type {
  AiStatus,
  AiStatusReason,
  ChatMessage,
  ValidatedTransaction,
} from "@/lib/ai/types";

/**
 * POST /api/assistant/chat
 *
 * Alur:
 * 1. Auth + bisnis (RLS aktif — hanya data milik pengguna ini).
 * 2. Verifikasi conversationId milik pengguna; bila tidak → buang.
 * 3. Muat riwayat ≤ 14 pesan; buat conversation baru bila perlu.
 * 4. Bila editFromMessageId ada: hapus pesan user itu dan semua pesan
 *    setelahnya (kirim ulang), lalu lanjut seperti pesan baru.
 * 5. Simpan pesan pengguna, panggil LLM (atau Mode Simulasi berlabel).
 * 6. Simpan balasan assistant (+ structured_data) dan kembalikan intent —
 *    TIDAK MENYIMPAN TRANSAKSI di sini. Simpan hanya via /api/assistant/save
 *    setelah konfirmasi pengguna. Transaksi yang sudah tersimpan tidak
 *    dihapus saat pesan chat diedit.
 */

const MESSAGE_ID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: Request) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json(
      { error: "Supabase belum dikonfigurasi. Isi .env.local terlebih dahulu." },
      { status: 503 }
    );
  }

  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Sesi berakhir. Silakan login ulang." }, { status: 401 });
  }

  const body = (await request.json().catch(() => null)) as {
    message?: unknown;
    conversationId?: unknown;
    editFromMessageId?: unknown;
  } | null;

  const message = typeof body?.message === "string" ? body.message.trim() : "";
  if (message.length === 0 || message.length > 1000) {
    return NextResponse.json(
      { error: "Pesan wajib diisi (maksimal 1000 karakter)." },
      { status: 400 }
    );
  }

  let editFromMessageId: string | null = null;
  if (body?.editFromMessageId != null && body.editFromMessageId !== "") {
    if (
      typeof body.editFromMessageId !== "string" ||
      !MESSAGE_ID_RE.test(body.editFromMessageId)
    ) {
      return NextResponse.json(
        { error: "Pesan yang diedit tidak valid." },
        { status: 400 }
      );
    }
    if (typeof body.conversationId !== "string" || body.conversationId.length === 0) {
      return NextResponse.json(
        { error: "Pesan yang diedit tidak ditemukan di percakapan ini." },
        { status: 400 }
      );
    }
    editFromMessageId = body.editFromMessageId;
  }

  // ---------- rate limiting (AI-R3.2) ----------
  // 10 permintaan/menit + 200 permintaan/hari per user. Ditempatkan
  // SEBELUM lookup bisnis & pemanggilan LLM agar spam tidak memakan
  // query DB maupun token provider. Keputusan dari limit() atomik
  // Upstash (lihat src/lib/rate-limit.ts); fail-open saat limiter error.
  const rate = await checkRateLimit("chat", user.id);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: rateLimitMessage(rate, "Terlalu banyak permintaan. Coba lagi dalam beberapa saat.") },
      {
        status: 429,
        headers: { "Retry-After": String(rate.retryAfterSeconds) },
      }
    );
  }

  // ---------- bisnis ----------
  const { data: business } = await supabase
    .from("businesses")
    .select("id, name")
    .eq("owner_id", user.id)
    .maybeSingle();

  if (!business) {
    return NextResponse.json({ error: "Profil bisnis belum ada." }, { status: 409 });
  }

  // ---------- conversation (verifikasi kepemilikan) ----------
  let conversationId: string | null = null;
  if (typeof body?.conversationId === "string") {
    const { data: convo } = await supabase
      .from("ai_conversations")
      .select("id, business_id")
      .eq("id", body.conversationId)
      .maybeSingle();
    // RLS sudah membatasi ke milik pengguna; cek ekstra agar eksplisit
    if (convo && convo.business_id === business.id) {
      conversationId = convo.id;
    }
    // conversationId tidak valid → diabaikan (percakapan baru), bukan error
  }

  let isNewConversation = false;
  if (!conversationId) {
    const { data: created, error } = await supabase
      .from("ai_conversations")
      .insert({ business_id: business.id, title: message.slice(0, 60) })
      .select("id")
      .single();
    if (error || !created) {
      logDbError(
        { route: "api/assistant/chat", table: "ai_conversations", op: "insert" },
        error
      );
      return NextResponse.json({ error: "Gagal memulai percakapan." }, { status: 500 });
    }
    conversationId = created.id;
    isNewConversation = true;
  }

  if (editFromMessageId && !conversationId) {
    return NextResponse.json(
      { error: "Pesan yang diedit tidak ditemukan di percakapan ini." },
      { status: 400 }
    );
  }

  // ---------- edit & kirim ulang ----------
  // Hapus pesan user yang diedit DAN semua pesan sesudahnya, supaya
  // riwayat yang masuk ke LLM tidak masih memuat versi lama. Hanya
  // pesan role=user di percakapan yang sudah terverifikasi. Transaksi
  // tersimpan tidak ikut terhapus.
  if (editFromMessageId && conversationId) {
    const { data: target, error: targetError } = await supabase
      .from("ai_messages")
      .select("id, role, conversation_id, created_at")
      .eq("id", editFromMessageId)
      .maybeSingle();

    if (targetError) {
      logDbError(
        {
          route: "api/assistant/chat",
          table: "ai_messages",
          op: "select",
          step: "pesan yang diedit",
        },
        targetError
      );
      return NextResponse.json(
        { error: "Gagal memperbarui pesan. Coba lagi." },
        { status: 500 }
      );
    }

    if (
      !target ||
      target.conversation_id !== conversationId ||
      target.role !== "user"
    ) {
      return NextResponse.json(
        { error: "Pesan yang diedit tidak ditemukan di percakapan ini." },
        { status: 400 }
      );
    }

    const { data: tail, error: tailError } = await supabase
      .from("ai_messages")
      .select("id")
      .eq("conversation_id", conversationId)
      .gte("created_at", target.created_at);

    if (tailError) {
      logDbError(
        {
          route: "api/assistant/chat",
          table: "ai_messages",
          op: "select",
          step: "pesan setelah edit",
        },
        tailError
      );
      return NextResponse.json(
        { error: "Gagal memperbarui pesan. Coba lagi." },
        { status: 500 }
      );
    }

    const ids = [
      ...new Set([
        ...(tail ?? []).map((row) => String(row.id)),
        String(target.id),
      ]),
    ];

    const { error: deleteError } = await supabase
      .from("ai_messages")
      .delete()
      .in("id", ids)
      .eq("conversation_id", conversationId);

    if (deleteError) {
      logDbError(
        {
          route: "api/assistant/chat",
          table: "ai_messages",
          op: "delete",
          step: "kirim ulang",
        },
        deleteError
      );
      return NextResponse.json(
        { error: "Gagal memperbarui pesan. Coba lagi." },
        { status: 500 }
      );
    }
  }

  // ---------- riwayat (AI-R1: 14 pesan TERBARU, urutan kronologis) ----------
  // Query memakai order DESC + limit 14 sehingga yang terambil adalah
  // pesan-pesan TERBARU (bukan 14 terawal); hasil dibalik di memori agar
  // runAssistant menerima urutan lama → baru seperti sebelumnya.
  // slice(-14) = pembatas ganda yang mempertahankan batas 14 pesan apa pun
  // perilaku driver (limit sudah ditegakkan server oleh PostgREST).
  const { data: historyRows } = await supabase
    .from("ai_messages")
    .select("role, content, structured_data")
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: false })
    .limit(14);

  const history: Array<{ role: "user" | "assistant"; content: string }> = [
    ...(historyRows ?? []),
  ]
    .reverse()
    .slice(-14)
    .map((row) => {
      const data = row.structured_data as {
        transaction?: {
          type?: string;
          title?: string;
          quantity?: number;
          unit_price?: number;
          payment_method?: string | null;
          transacted_at?: string | null;
        } | null;
      } | null;
      const tx = data?.transaction;
      const content =
        row.role === "assistant" && tx
          ? `[draf transaksi: ${tx.type ?? ""} "${tx.title ?? ""}", qty=${tx.quantity ?? 1}, harga=${tx.unit_price ?? 0}, metode=${tx.payment_method ?? "belum"}, tgl=${tx.transacted_at ?? "hari ini"}]\n${row.content}`
          : row.content;
      return { role: row.role as "user" | "assistant", content };
    });

  // PESAN PENGGUNA SAAT INI WAJIB ikut dikirim ke AI. Riwayat di atas diambil
  // SEBELUM pesan ini disimpan (jadi tidak memuatnya) — tanpa baris ini AI
  // hanya melihat pesan-pesan SEBELUMNYA: percakapan baru = tanpa pesan
  // pengguna sama sekali (sapaan generik / error 400), percakapan lanjutan =
  // menjawab pesan yang lalu (balasan "tidak nyambung").
  history.push({ role: "user", content: message });

  // Pesan pertama percakapan yang diedit → judul daftar ikut teks baru.
  if (editFromMessageId && history.length === 1) {
    const { error: titleError } = await supabase
      .from("ai_conversations")
      .update({ title: message.slice(0, 60) })
      .eq("id", conversationId);
    if (titleError) {
      logDbError(
        {
          route: "api/assistant/chat",
          table: "ai_conversations",
          op: "update",
          step: "judul setelah edit",
        },
        titleError
      );
    }
  }

  // ---------- simpan pesan pengguna ----------
  const { data: userMsg, error: userMsgError } = await supabase
    .from("ai_messages")
    .insert({
      conversation_id: conversationId,
      role: "user",
      content: message,
    })
    .select("id")
    .maybeSingle();
  if (userMsgError) {
    logDbError(
      {
        route: "api/assistant/chat",
        table: "ai_messages",
        op: "insert",
        step: "pesan pengguna",
      },
      userMsgError
    );
    return NextResponse.json({ error: "Gagal menyimpan pesan." }, { status: 500 });
  }

  // ---------- panggil LLM / simulasi ----------
  // Dibungkus try/catch: output LLM/parser adalah data tak terpercaya.
  // Bila terjadi kesalahan tak terduga di tahap ini (mis. data tanggal
  // yang mustahil), responsnya JSON error yang aman — bukan exception
  // polos yang berubah menjadi HTTP 500 tanpa pesan.
  let simulationMode = true;
  let aiStatus: AiStatus = "simulation";
  let aiStatusReason: AiStatusReason | undefined;
  let safeTransaction: ValidatedTransaction | null = null;
  let replyText = "";

  try {
    // Toolkit BACA-SAJA: klien Supabase milik pengguna (RLS) + business_id
    // dari server → asisten bisa menjawab dari data nyata tanpa bisa
    // mengubahnya (penyimpanan transaksi tetap lewat konfirmasi pengguna).
    const result = await runAssistant(
      history,
      business.name,
      createToolkit(supabase, business.id)
    );
    simulationMode = result.simulationMode;
    // AI-R2: status TRI-STATE berasal dari hasil runAssistant
    // (bukan sekadar keberadaan API key) — simulation vs provider_error
    // dibedakan eksplisit. Fallback defensif untuk kontrak lama.
    aiStatus =
      result.status ??
      (result.simulationMode ? "simulation" : "connected");
    aiStatusReason = result.reason;

    // Validasi hasil (LLM TIDAK dipercaya mentah) — untuk ditandai di reply
    const validated = result.parsed.transaction
      ? validateTransaction(result.parsed.transaction)
      : null;
    safeTransaction = validated?.valid ? validated.data : null;
    replyText =
      result.parsed.transaction && !validated?.valid
        ? `Data transaksinya belum lengkap: ${validated?.errors.join(" ")} — tolong tuliskan lebih rinci ya.`
        : result.parsed.reply;

    // Preview transaksi dari AI: ringkasan DETERMINISTIK buatan server —
    // tegas bahwa BELUM tersimpan (LLM kadang menulis "sudah tercatat").
    if (safeTransaction && !result.simulationMode) {
      replyText = buildPreviewReply(safeTransaction, result.parsed.reply);
    }

    // Pengecekan angka: nominal Rupiah pada jawaban data harus berpijak pada
    // hasil tool (atau pesan pengguna). Bila tidak → jangan tampilkan angka
    // yang tak jelas asalnya.
    if (result.toolData && !safeTransaction) {
      const ungrounded = findUngroundedAmounts(replyText, [result.toolData, message]);
      if (ungrounded.length > 0) {
        logAppError("api/assistant/chat: angka jawaban tidak berpijak pada data", {
          count: ungrounded.length,
        });
        replyText =
          "Aku belum yakin dengan angka yang kuhitung untuk pertanyaan ini, jadi tidak kutampilkan. " +
          "Lihat angka resminya di menu Laporan, atau tanyakan lagi dengan periode yang lebih spesifik (mis. \"omzet hari ini\").";
      }
    }

    // Anti-pengulangan: jawaban identik dengan balasan sebelumnya hanya
    // membingungkan — beri petunjuk konkret untuk maju.
    const lastAssistant = (historyRows ?? []).find((r) => r.role === "assistant");
    if (
      !safeTransaction &&
      lastAssistant &&
      typeof lastAssistant.content === "string" &&
      lastAssistant.content.trim() !== "" &&
      lastAssistant.content.trim() === replyText.trim()
    ) {
      replyText +=
        "\n\n(Jawabanku sama dengan sebelumnya.) Coba tulis lebih rinci — misalnya sebut produk, jumlah, dan harga — " +
        "atau gunakan menu Kasir, Transaksi, atau Laporan.";
    }
  } catch (error) {
    logAppError("api/assistant/chat: proses pesan", error);
    return NextResponse.json(
      { error: "Maaf, terjadi kesalahan saat memproses pesanmu. Silakan coba kirim lagi." },
      { status: 500 }
    );
  }

  // ---------- simpan balasan assistant ----------
  const structured: Record<string, unknown> = {
    reply: replyText,
    action_type: safeTransaction ? "transaction_ready" : "none",
    simulation_mode: simulationMode,
  };
  if (safeTransaction) structured.transaction = safeTransaction;

  const { data: assistantMsg, error: assistantMsgError } = await supabase
    .from("ai_messages")
    .insert({
      conversation_id: conversationId,
      role: "assistant",
      content: replyText,
      structured_data: structured,
    })
    .select("id, created_at")
    .single();

  if (assistantMsgError || !assistantMsg) {
    logDbError(
      {
        route: "api/assistant/chat",
        table: "ai_messages",
        op: "insert",
        step: "balasan AI",
      },
      assistantMsgError
    );
    return NextResponse.json({ error: "Gagal menyimpan balasan." }, { status: 500 });
  }

  const chatMessage: ChatMessage = {
    id: assistantMsg.id,
    role: "assistant",
    content: replyText,
    transaction: safeTransaction,
    aiStatus,
  };

  return NextResponse.json({
    reply: replyText,
    action_type: safeTransaction ? "transaction_ready" : "none",
    transaction: safeTransaction,
    ...(userMsg?.id ? { userMessageId: userMsg.id } : {}),
    aiMessageId: assistantMsg.id,
    conversationId,
    isNewConversation,
    // kompatibilitas lama + tri-state AI-R2
    simulationMode,
    aiStatus,
    ...(aiStatusReason ? { aiStatusReason } : {}),
  });
}
