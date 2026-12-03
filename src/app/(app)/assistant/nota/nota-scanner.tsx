"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ScanLine, UploadCloud, Loader2, TriangleAlert, CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { formatIDR } from "@/lib/format";
import type { ReceiptOcrResult } from "@/lib/ocr/types";
import { buildItemsNote, needsReview, usableValue } from "@/lib/ocr/draft-view";
import type { TransactionType, PaymentMethod } from "@/types";

/**
 * AI RECEIPT SCANNER — UI upload → draft review → simpan.
 * Prinsip: OCR hanya menghasilkan DRAFT; user mengoreksi & mengonfirmasi
 * sebelum POST /api/assistant/nota-save menulis transactions
 * (source='receipt_scan'). request_id UUID dibuat per draft untuk
 * idempotency — retry memakai UUID yang sama.
 */

type Phase = "idle" | "scanning" | "review" | "saving" | "saved" | "error";

interface DraftForm {
  type: TransactionType;
  title: string;
  unitPrice: string;
  transactedAt: string;
  paymentMethod: PaymentMethod | "";
  notes: string;
}

/** Sisi terpanjang foto setelah dikecilkan — cukup tajam untuk teks nota */
const MAX_IMAGE_SIDE = 1600;

/**
 * Kecilkan foto di browser sebelum upload (JPEG ±85%). Foto HP 3–10 MB
 * menjadi ±300–800 KB → di bawah batas model vision (3 MB) & batas body
 * Vercel. Gagal (format tak didukung browser, dsb.) → kirim file asli;
 * server tetap memvalidasi ukuran & format.
 */
async function shrinkImage(file: File): Promise<File> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(bitmap.width, bitmap.height));
    if (scale === 1 && file.size <= 1_500_000) {
      bitmap.close();
      return file;
    }
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.85)
    );
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], "nota.jpg", { type: "image/jpeg" });
  } catch {
    return file;
  }
}

const REVIEW_CLASS = "border-amber-400 ring-1 ring-amber-300";

function ReviewHint({ show }: { show: boolean }) {
  if (!show) return null;
  return <p className="text-xs text-amber-700">Perlu dicek — tidak cocok persis dengan teks nota.</p>;
}

export function NotaScanner() {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const requestIdRef = useRef<string>(crypto.randomUUID());

  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string>("");
  const [result, setResult] = useState<ReceiptOcrResult | null>(null);
  const [rawOpen, setRawOpen] = useState(false);
  const [form, setForm] = useState<DraftForm>({
    type: "expense",
    title: "",
    unitPrice: "",
    transactedAt: "",
    paymentMethod: "",
    notes: "",
  });
  const [summary, setSummary] = useState("");

  async function onFile(file: File | undefined) {
    if (!file) return;
    setPhase("scanning");
    setError("");
    setResult(null);
    requestIdRef.current = crypto.randomUUID();
    try {
      const fd = new FormData();
      fd.append("image", await shrinkImage(file));
      const res = await fetch("/api/assistant/nota", { method: "POST", body: fd });
      const json = (await res.json().catch(() => ({}))) as Partial<ReceiptOcrResult> & { error?: string };
      if (!res.ok || !json.draft) {
        throw new Error(
          json.error ??
            (res.status === 413 ? "Foto terlalu besar. Coba foto ulang dengan resolusi lebih kecil." : "Gagal membaca nota.")
        );
      }
      const data = json as ReceiptOcrResult;
      setResult(data);
      const shop = usableValue(data.draft.shop_name);
      const total = usableValue(data.draft.total);
      const date = usableValue(data.draft.transacted_at);
      setForm({
        type: "expense",
        title: shop ? `Belanja di ${shop}`.slice(0, 160) : "Belanja dari nota",
        unitPrice: total !== null ? String(total) : "",
        transactedAt: date ?? "",
        paymentMethod: "",
        notes: data.simulation ? "" : buildItemsNote(data.draft.items),
      });
      setPhase("review");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal membaca nota.");
      setPhase("error");
    }
  }

  async function save() {
    const price = Number(String(form.unitPrice).replace(/[^\d.,-]/g, "").replace(/\./g, "").replace(",", "."));
    if (!form.title.trim()) return setError("Judul transaksi wajib diisi.");
    if (!Number.isFinite(price) || price <= 0) return setError("Total harga wajib angka lebih dari 0.");
    setPhase("saving");
    setError("");
    try {
      const res = await fetch("/api/assistant/nota-save", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          request_id: requestIdRef.current,
          transaction: {
            type: form.type,
            title: form.title.trim(),
            quantity: 1,
            unit_price: price,
            payment_method: form.paymentMethod || null,
            transacted_at: form.transactedAt || null,
            notes: form.notes.trim() || "",
          },
        }),
      });
      const json = (await res.json()) as { ok?: boolean; summary?: string; error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error ?? "Gagal menyimpan transaksi.");
      setSummary(json.summary ?? "Transaksi tersimpan.");
      setPhase("saved");
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal menyimpan transaksi.");
      setPhase("review");
    }
  }

  const set = <K extends keyof DraftForm>(k: K, v: DraftForm[K]) =>
    setForm((f) => ({ ...f, [k]: v }));

  return (
    <div className="space-y-6">
      <section>
        <h2 className="text-xl font-bold tracking-tight sm:text-2xl">Scan Nota</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Upload foto nota belanja — AI membacanya menjadi draf transaksi.
          Periksa & koreksi dulu sebelum menyimpan.
        </p>
      </section>

      {phase !== "review" && phase !== "saved" && (
        <section className="rounded-2xl border border-dashed border-line bg-card p-8 text-center">
          <ScanLine className="mx-auto h-10 w-10 text-primary" />
          <p className="mt-3 text-sm font-medium">Pilih foto nota (JPG, PNG, atau WebP — maks 10 MB)</p>
          <input
            ref={fileRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            onChange={(e) => onFile(e.target.files?.[0])}
          />
          <Button className="mt-4" onClick={() => fileRef.current?.click()} disabled={phase === "scanning"}>
            {phase === "scanning" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <UploadCloud className="mr-2 h-4 w-4" />}
            {phase === "scanning" ? "Membaca nota…" : "Upload Foto Nota"}
          </Button>
          {phase === "scanning" && <p className="mt-3 text-xs text-muted-foreground">Ini bisa memakan waktu beberapa detik.</p>}
        </section>
      )}

      {phase === "error" && (
        <section role="alert" className="flex items-start gap-2.5 rounded-2xl border border-expense/20 bg-expense/5 px-5 py-4 text-sm text-expense">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </section>
      )}

      {result && phase !== "saved" && (
        <section className="space-y-4 rounded-2xl border border-line bg-card p-5">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className={cn("rounded-full px-2.5 py-1 font-medium", result.simulation ? "bg-amber-100 text-amber-800" : "bg-primary/10 text-primary")}>
              {result.simulation ? "MODE SIMULASI — bukan pembacaan nyata" : `Provider: ${result.provider}`}
            </span>
            {result.warnings.map((w, i) => (
              <span key={i} className="rounded-full bg-muted px-2.5 py-1 text-muted-foreground">{w}</span>
            ))}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="nota-type">Jenis</Label>
              <select
                id="nota-type"
                value={form.type}
                onChange={(e) => set("type", e.target.value as TransactionType)}
                className="w-full rounded-lg border border-line bg-background px-3 py-2 text-sm"
              >
                <option value="expense">Pengeluaran (belanja)</option>
                <option value="income">Pemasukan (penjualan)</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="nota-title">Keterangan</Label>
              <Input
                id="nota-title"
                value={form.title}
                onChange={(e) => set("title", e.target.value)}
                maxLength={160}
                className={cn(needsReview(result.draft.shop_name) && REVIEW_CLASS)}
              />
              <ReviewHint show={needsReview(result.draft.shop_name)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="nota-total">Total (Rp)</Label>
              <Input
                id="nota-total"
                inputMode="numeric"
                value={form.unitPrice}
                onChange={(e) => set("unitPrice", e.target.value)}
                placeholder="contoh: 75.000"
                className={cn(needsReview(result.draft.total) && REVIEW_CLASS)}
              />
              <ReviewHint show={needsReview(result.draft.total)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="nota-date">Tanggal</Label>
              <Input
                id="nota-date"
                type="date"
                value={form.transactedAt}
                onChange={(e) => set("transactedAt", e.target.value)}
                className={cn(needsReview(result.draft.transacted_at) && REVIEW_CLASS)}
              />
              <ReviewHint show={needsReview(result.draft.transacted_at)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="nota-pay">Metode bayar</Label>
              <select
                id="nota-pay"
                value={form.paymentMethod}
                onChange={(e) => set("paymentMethod", e.target.value as PaymentMethod | "")}
                className="w-full rounded-lg border border-line bg-background px-3 py-2 text-sm"
              >
                <option value="">— pilih —</option>
                <option value="cash">Tunai</option>
                <option value="transfer">Transfer</option>
                <option value="qris">QRIS</option>
                <option value="ewallet">E-Wallet</option>
              </select>
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="nota-notes">Catatan</Label>
              <Input id="nota-notes" value={form.notes} onChange={(e) => set("notes", e.target.value)} maxLength={500} placeholder="Opsional" />
            </div>
          </div>

          {!result.simulation && result.draft.items.length > 0 && (
            <div className="overflow-x-auto rounded-xl border border-line">
              <table className="w-full text-sm">
                <thead className="bg-muted/60 text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-medium">Item terbaca</th>
                    <th className="px-3 py-2 text-right font-medium">Qty</th>
                    <th className="px-3 py-2 text-right font-medium">Harga</th>
                    <th className="px-3 py-2 text-right font-medium">Subtotal</th>
                  </tr>
                </thead>
                <tbody>
                  {result.draft.items.map((it, i) => {
                    const cell = (f: typeof it.total, money: boolean) => {
                      const v = usableValue(f);
                      return (
                        <span className={cn(needsReview(f) && "rounded bg-amber-100 px-1 text-amber-800")}>
                          {v === null ? "—" : money ? formatIDR(v) : String(v).replace(".", ",")}
                        </span>
                      );
                    };
                    return (
                      <tr key={i} className="border-t border-line">
                        <td className="px-3 py-2">
                          <span className={cn(needsReview(it.name) && "rounded bg-amber-100 px-1 text-amber-800")}>
                            {usableValue(it.name) ?? "—"}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right">{cell(it.quantity, false)}</td>
                        <td className="px-3 py-2 text-right">{cell(it.unit_price, true)}</td>
                        <td className="px-3 py-2 text-right">{cell(it.total, true)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <p className="border-t border-line px-3 py-2 text-xs text-muted-foreground">
                Rincian item dicatat di kolom Catatan. Yang disimpan: satu transaksi sebesar Total.
                Tanda kuning = perlu dicek.
              </p>
            </div>
          )}

          {form.unitPrice && (
            <p className="text-sm text-muted-foreground">
              Total transaksi: <span className="font-semibold text-foreground">{formatIDR(Number(String(form.unitPrice).replace(/[^\d.,-]/g, "").replace(/\./g, "").replace(",", ".")) || 0)}</span>
            </p>
          )}

          {error && (
            <p role="alert" className="flex items-center gap-2 text-sm text-expense">
              <TriangleAlert className="h-4 w-4" /> {error}
            </p>
          )}

          <div className="flex flex-wrap gap-2">
            <Button onClick={save} disabled={phase === "saving"}>
              {phase === "saving" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Simpan Transaksi
            </Button>
            <Button variant="outline" onClick={() => { setPhase("idle"); setResult(null); setError(""); }}>
              Scan Ulang
            </Button>
            <Button variant="ghost" onClick={() => setRawOpen((v) => !v)}>
              {rawOpen ? "Sembunyikan teks mentah" : "Lihat teks mentah OCR"}
            </Button>
          </div>

          {rawOpen && (
            <pre className="max-h-64 overflow-auto rounded-xl bg-muted p-4 text-xs whitespace-pre-wrap">{result.rawText || "(tidak ada teks terbaca)"}</pre>
          )}
        </section>
      )}

      {phase === "saved" && (
        <section className="flex items-start gap-3 rounded-2xl border border-income/20 bg-income/5 px-5 py-4 text-sm">
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-income" />
          <div>
            <p className="font-medium text-income">{summary}</p>
            <p className="mt-1 text-muted-foreground">Tercatat sebagai transaksi dari pemindaian nota.</p>
            <Button className="mt-3" variant="outline" size="sm" onClick={() => { setPhase("idle"); setResult(null); setSummary(""); setError(""); }}>
              Scan Nota Lain
            </Button>
          </div>
        </section>
      )}
    </div>
  );
}
