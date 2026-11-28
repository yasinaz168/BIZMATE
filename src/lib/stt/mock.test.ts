import { describe, expect, it } from "vitest";
import { MOCK_STT } from "./mock";
import type { SttAudioInput } from "./types";

describe("Speech-to-Text: MOCK provider", () => {
  it("mengembal teks simulasi deterministik", async () => {
    const audio: SttAudioInput = {
      bytes: new ArrayBuffer(1),
      mimeType: "audio/webm",
    };
    const result = await MOCK_STT.transcribe(audio);
    expect(result.provider).toBe("mock");
    expect(result.simulation).toBe(true);
    expect(result.text).toBeTruthy();
    expect(typeof result.text).toBe("string");
  });
});
