"use client";

import { useEffect, useRef, useState } from "react";
import { Mic, MicOff, Loader2 } from "lucide-react";

/**
 * Komponen Audio Recorder browser → POST /api/assistant/stt → teks.
 *
 * - Menggunakan MediaRecorder API: WebM, atau MP4 di Safari/iPhone yang
 *   tidak mendukung WebM.
 * - Saat berhenti → POST ke `/api/assistant/stt` → panggil `onTranscript(text)`.
 * - UI minimal: tombol mic + status (recording/processing/ready) + pesan
 *   error bila mikrofon ditolak atau transkripsi gagal.
 * - Rekaman berhenti otomatis setelah MAX_RECORDING_SECONDS.
 */

const MAX_RECORDING_SECONDS = 120;

const RECORDING_FORMATS = [
  { mimeType: "audio/webm", fileName: "recording.webm" },
  { mimeType: "audio/mp4", fileName: "recording.m4a" },
] as const;

interface AudioRecorderProps {
  onTranscript: (text: string) => void;
}

export function AudioRecorder({ onTranscript }: AudioRecorderProps) {
  const [isRecording, setIsRecording] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState("");
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  useEffect(() => {
    if (!isRecording) return;
    const timer = setTimeout(() => mediaRecorderRef.current?.stop(), MAX_RECORDING_SECONDS * 1000);
    return () => clearTimeout(timer);
  }, [isRecording]);

  async function startRecording() {
    setError("");
    const format =
      typeof MediaRecorder === "undefined"
        ? undefined
        : RECORDING_FORMATS.find((f) => MediaRecorder.isTypeSupported(f.mimeType));
    if (!format || !navigator.mediaDevices) {
      setError("Browser ini belum mendukung rekam suara. Ketik saja pesannya.");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream, { mimeType: format.mimeType });
      mediaRecorderRef.current = mr;
      chunksRef.current = [];

      mr.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };

      mr.onstop = async () => {
        const blob = new Blob(chunksRef.current, { type: format.mimeType });
        stream.getTracks().forEach((t) => t.stop());
        setIsRecording(false);
        setIsProcessing(true);

        try {
          const arrayBuffer = await blob.arrayBuffer();
          const formData = new FormData();
          formData.append("audio", new Blob([arrayBuffer], { type: format.mimeType }), format.fileName);
          const res = await fetch("/api/assistant/stt", {
            method: "POST",
            body: formData,
          });
          const data = (await res.json().catch(() => ({}))) as { text?: string; error?: string };
          if (!res.ok) {
            setError(data.error ?? "Gagal mengubah suara menjadi teks. Coba lagi.");
          } else if (data.text?.trim()) {
            onTranscript(data.text);
          } else {
            setError("Suara tidak terdengar jelas. Coba rekam lagi.");
          }
        } catch {
          setError("Gagal mengirim rekaman. Periksa internetmu, lalu coba lagi.");
        } finally {
          setIsProcessing(false);
        }
      };

      mr.start();
      setIsRecording(true);
    } catch {
      setError("Mikrofon tidak bisa dipakai. Izinkan akses mikrofon di browser, lalu coba lagi.");
    }
  }

  function stopRecording() {
    if (mediaRecorderRef.current && isRecording) {
      mediaRecorderRef.current.stop();
    }
  }

  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        onClick={isRecording ? stopRecording : startRecording}
        disabled={isProcessing}
        className={`flex h-10 w-10 items-center justify-center rounded-full border transition-colors ${
          isRecording
            ? "border-expense/30 bg-expense/5 text-expense"
            : "border-line bg-surface text-muted-foreground hover:border-primary/40 hover:text-primary-ink"
        }`}
        title={isRecording ? "Berhenti" : "Rekam suara"}
        aria-label={isRecording ? "Berhenti merekam" : "Rekam suara"}
      >
        {isProcessing ? (
          <Loader2 className="animate-spin h-5 w-5" />
        ) : isRecording ? (
          <MicOff className="h-5 w-5" />
        ) : (
          <Mic className="h-5 w-5" />
        )}
      </button>
      {isRecording && (
        <span className="text-xs text-muted-foreground">Merekam…</span>
      )}
      {error && (
        <span role="alert" className="text-xs text-expense">
          {error}
        </span>
      )}
    </div>
  );
}
