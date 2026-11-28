"use client";

import { useState, useRef } from "react";
import { Mic, MicOff, Loader2 } from "lucide-react";

/**
 * Komponen Audio Recorder browser → POST /api/assistant/stt → teks.
 *
 * - Menggunakan MediaRecorder API (WebM/MP3).
 * - Saat berhenti → POST ke `/api/assistant/stt` → panggil `onTranscript(text)`.
 * - UI minimal: tombol mic + status (recording/processing/ready).
 */

const MAX_RECORDING_SECONDS = 120;

interface AudioRecorderProps {
  onTranscript: (text: string) => void;
}

export function AudioRecorder({ onTranscript }: AudioRecorderProps) {
  const [isRecording, setIsRecording] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  async function startRecording() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream, { mimeType: "audio/webm" });
      mediaRecorderRef.current = mr;
      chunksRef.current = [];

      mr.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };

      mr.onstop = async () => {
        const blob = new Blob(chunksRef.current, { type: "audio/webm" });
        stream.getTracks().forEach((t) => t.stop());
        setIsRecording(false);
        setIsProcessing(true);

        try {
          const arrayBuffer = await blob.arrayBuffer();
          const formData = new FormData();
          formData.append("audio", new Blob([arrayBuffer], { type: "audio/webm" }), "recording.webm");
          const res = await fetch("/api/assistant/stt", {
            method: "POST",
            body: formData,
          });
          const data = await res.json();
          if (data.text) onTranscript(data.text);
        } catch {
          // Error diam-diamkan (opsional: bisa tambah notifikasi)
        } finally {
          setIsProcessing(false);
        }
      };

      mr.start();
      setIsRecording(true);
    } catch {
      // Error diam-diam (opsional: izinkan microphone?)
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
    </div>
  );
}
