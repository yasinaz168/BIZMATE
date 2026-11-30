"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { CircleAlert, CircleCheck, FlaskConical, Loader2, ScanLine, Upload } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { ReceiptOcrResult } from "@/lib/ocr/types";
import { newAiRequestId } from "@/lib/ai/save-idempotency";

/**
 * UPLOAD FOTO NOTA (Tahap 5) — alur:
 * 1. Pilih foto → POST /api/assistant/nota (OCR di server, hanya DRAFT).
 * 2. Draft ditampilkan sebagai FORM yang bisa diedit. Field tak terbaca
 *    dibiarkan kosong — sistem tidak menebak.
 * 3. Simpan HANYA setelah pengguna menekan "Simpan" → /api/assistant/save
 *    (validasi ulang + total dihitung server, source "receipt_scan",
 *    idempotent lewat request_id).
 */

const MAX_BYTES = 10 * 1024 * 1024;
const ACCEPT = "image/jpeg,image/png,image/webp";

interface OcrResponse extends Pick<ReceiptOcrResult, "provider" | "simulation" | "rawText" | "draft" | "warnings"> {
  ok: boolean;
  error?: string;
}

interface FormState {
  type: "income" | "expense";
  title: string;
  total: string;
  date: string;
  payment: string;
  notes: string;
}

function draftToForm(result: ReceiptOcrResult): FormState {
  const { draft } = result;
  const shop = draft.shop_name.value;
  const itemNames = draft.items
    .map((i) => i.name.value)
    .filter((n): n is string => Boolean(n));
  return {
    type: "expense",
    title: shop ? `Pembelian di ${shop}` : "",
    total: draft.total.value !== null ? String(Math.round(draft.total.value)) : "",
    date: draft.transacted_at.value ?? "",
    payment: "",
    notes: itemNames.length > 0 ? `Item: ${itemNames.join(", ")}`.slice(0, 500) : "",
  };
}

export function NotaScanner() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [result, setResult] = useState<OcrResponse | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  // request_id dibuat SEKALI per draf → klik ganda/retry tidak menggandakan transaksi
  const [requestId, setRequestId] = useState(() => newAiRequestId());

  function reset() {
    if (preview) URL.revokeObjectURL(preview);
    setFile(null);
    setPreview(null);
    setResult(null);
    setForm(null);
    setError(null);
    setSaved(null);
    setRequestId(newAiRequestId());
    if (inputRef.current) inputRef.current.value = "";
  }

  function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    const picked = e.target.files?.[0] ?? null;
    setError(null);
    setResult(null);
    setForm(null);
    setSaved(null);
    if (!picked) return;
    if (picked.size > MAX_BYTES) {
      setError("Ukuran gambar melebihi 10 MB.");
      return;
    }
    if (preview) URL.revokeObjectURL(preview);
    setFile(picked);
    setPreview(URL.createObjectURL(picked));
    setRequestId(newAiRequestId());
  }

  async function scan() {
    if (!file) return;
    setScanning(true);
    setError(null);
    try {
      const body = new FormData();
      body.append("image", file);
      const res = await fetch("/api/assistant/nota", { method: "POST", body });
      const json = (await res.json().catch(() => null)) as OcrResponse | null;
      if (!res.ok || !json?.ok) {
        setError(json?.error ?? "Gagal membaca nota. Silakan coba lagi.");
        return;
      }
      setResult(json);
      setForm(draftToForm(json));
    } catch {
      setError("Tidak dapat terhubung ke server. Periksa koneksi, lalu coba lagi.");
    } finally {
      setScanning(false);
    }
  }

  async function save() {
    if (!form) return;
    setSaving(true);
    setError(null);
    const total = Number(form.total.replace(/[^\d.]/g, ""));
    try {
      const res = await fetch("/api/assistant/save", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          request_id: requestId,
          source: "receipt_scan",
          transaction: {
            type: form.type,
            title: form.title,
            quantity: 1,
            unit_price: total,
            payment_method: form.payment || null,
            transacted_at: form.date || null,
            notes: form.notes,
          },
        }),
      });
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        summary?: string;
        error?: string;
        errors?: string[];
      } | null;
      if (!res.ok || !json?.ok) {
        setError([json?.error, ...(json?.errors ?? [])].filter(Boolean).join(" ") || "Gagal menyimpan.");
        return;
      }
      setSaved(json.summary ?? "Transaksi tersimpan.");
    } catch {
      setError("Tidak dapat terhubung ke server. Periksa koneksi, lalu coba lagi.");
    } finally {
      setSaving(false);
    }
  }

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((f) => (f ? { ...f, [key]: value } : f));

  if (saved) {
    return (
      <div className="rounded-2xl border border-primary/25 bg-primary/5 p-6">
        <p className="flex items-center gap-2 text-sm font-semibold text-primary-ink">
          <CircleCheck className="h-5 w-5" /> {saved}
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button onClick={reset}>Scan nota lain</Button>
          <Link href="/transaksi" className={buttonVariants({ variant: "outline" })}>
            Lihat transaksi
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
      {/* Kolom 1: unggah */}
      <div className="space-y-4 rounded-2xl border border-line bg-surface p-5 shadow-card">
        <div>
          <h3 className="text-base font-semibold">1. Unggah foto nota</h3>
          <p className="text-xs text-muted-foreground">JPG, PNG, atau WebP · maksimal 10 MB</p>
        </div>

        <label
          htmlFor="nota-file"
          className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-line bg-background px-4 py-8 text-center hover:bg-muted/50"
        >
          {preview ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={preview} alt="Pratinjau nota" className="max-h-72 rounded-lg object-contain" />
          ) : (
            <>
              <Upload className="h-7 w-7 text-muted-foreground" />
              <span className="text-sm font-medium">Klik untuk memilih foto</span>
            </>
          )}
        </label>
        <input
          id="nota-file"
          ref={inputRef}
          type="file"
          accept={ACCEPT}
          capture="environment"
          className="sr-only"
          onChange={onPick}
        />

        <div className="flex flex-wrap gap-2">
          <Button onClick={scan} disabled={!file || scanning}>
            {scanning ? <Loader2 className="animate-spin" /> : <ScanLine />}
            {scanning ? "Membaca nota…" : "Baca nota"}
          </Button>
          {file && (
            <Button variant="outline" onClick={reset} disabled={scanning || saving}>
              Ganti foto
            </Button>
          )}
        </div>
      </div>

      {/* Kolom 2: periksa & simpan */}
      <div className="space-y-4 rounded-2xl border border-line bg-surface p-5 shadow-card">
        <div>
          <h3 className="text-base font-semibold">2. Periksa & simpan</h3>
          <p className="text-xs text-muted-foreground">
            Kamu selalu bisa mengoreksi. Tidak ada yang tersimpan sebelum kamu menekan Simpan.
          </p>
        </div>

        {error && (
          <p role="alert" className="flex items-start gap-2 rounded-xl bg-expense/5 px-4 py-3 text-sm text-expense">
            <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" /> {error}
          </p>
        )}

        {!form || !result ? (
          <p className="rounded-xl bg-muted/60 px-4 py-10 text-center text-sm text-muted-foreground">
            Hasil bacaan nota akan muncul di sini.
          </p>
        ) : (
          <div className="space-y-4">
            {result.simulation && (
              <p className="flex items-start gap-2 rounded-xl border border-amber-300/50 bg-amber-50 px-4 py-3 text-xs text-amber-900">
                <FlaskConical className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  <strong>MODE SIMULASI</strong> — ini data contoh, bukan hasil pembacaan foto
                  sungguhan. Ganti semua isian dengan data nota aslimu sebelum menyimpan.
                </span>
              </p>
            )}
            {result.warnings
              .filter((w) => !result.simulation || !/SIMULASI/i.test(w))
              .map((w) => (
                <p key={w} className="text-xs text-muted-foreground">
                  • {w}
                </p>
              ))}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="n-type">Jenis</Label>
                <Select
                  id="n-type"
                  value={form.type}
                  onChange={(e) => set("type", e.target.value as FormState["type"])}
                >
                  <option value="expense">Pengeluaran</option>
                  <option value="income">Pemasukan</option>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="n-date">Tanggal</Label>
                <Input id="n-date" type="date" value={form.date} onChange={(e) => set("date", e.target.value)} />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="n-title">Keterangan</Label>
                <Input
                  id="n-title"
                  value={form.title}
                  maxLength={160}
                  placeholder="Mis. Pembelian bahan di Toko Makmur"
                  onChange={(e) => set("title", e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="n-total">Total (Rp)</Label>
                <Input
                  id="n-total"
                  inputMode="numeric"
                  value={form.total}
                  placeholder="Belum terbaca — isi manual"
                  onChange={(e) => set("total", e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="n-pay">Metode bayar</Label>
                <Select id="n-pay" value={form.payment} onChange={(e) => set("payment", e.target.value)}>
                  <option value="">Tunai (default)</option>
                  <option value="transfer">Transfer</option>
                  <option value="qris">QRIS</option>
                  <option value="ewallet">E-Wallet</option>
                </Select>
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="n-notes">Catatan</Label>
                <Textarea
                  id="n-notes"
                  rows={3}
                  maxLength={500}
                  value={form.notes}
                  onChange={(e) => set("notes", e.target.value)}
                />
              </div>
            </div>

            <Button onClick={save} disabled={saving} className="w-full sm:w-auto">
              {saving && <Loader2 className="animate-spin" />}
              {saving ? "Menyimpan…" : "Simpan transaksi"}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
