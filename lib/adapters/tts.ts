// Text-to-speech adapters (interviewer voice). Swap with TTS_PROVIDER.
// The browser falls back to speechSynthesis (en-IN) if this fails.

import { env } from "../config";
import { AppError } from "../errors";

export type TtsResult = { audio: Uint8Array; mimeType: string };

export interface TtsAdapter {
  id: string;
  synthesize(text: string): Promise<TtsResult>;
}

class ElevenLabsTts implements TtsAdapter {
  id = "elevenlabs";
  async synthesize(text: string): Promise<TtsResult> {
    if (!env.elevenKey || !env.elevenVoiceId) throw new AppError("CONFIG", { detail: "ELEVENLABS_API_KEY / ELEVENLABS_VOICE_ID missing" });
    // mp3 at 22 kHz / 32 kbps: small files for slow mobile networks
    const url = `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(env.elevenVoiceId)}?output_format=mp3_22050_32`;
    let lastErr = "";
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: { "xi-api-key": env.elevenKey, "content-type": "application/json", accept: "audio/mpeg" },
          body: JSON.stringify({
            text,
            model_id: env.elevenTtsModel,
            voice_settings: { stability: 0.5, similarity_boost: 0.75, speed: 0.95 },
          }),
          signal: AbortSignal.timeout(30_000),
        });
        if (res.ok) return { audio: new Uint8Array(await res.arrayBuffer()), mimeType: "audio/mpeg" };
        lastErr = `${res.status} ${(await res.text().catch(() => "")).slice(0, 300)}`;
        if (res.status < 500 && res.status !== 429) break;
      } catch (e) {
        lastErr = String(e);
      }
      await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
    }
    throw new AppError("TTS_FAILED", { detail: `elevenlabs tts: ${lastErr}` });
  }
}

/** Mock: a short silent WAV so playback code paths still run offline. */
class MockTts implements TtsAdapter {
  id = "mock";
  async synthesize(text: string): Promise<TtsResult> {
    const seconds = Math.min(4, 0.6 + text.split(/\s+/).length * 0.12);
    const sampleRate = 8000;
    const n = Math.floor(seconds * sampleRate);
    const buf = new ArrayBuffer(44 + n * 2);
    const v = new DataView(buf);
    const w = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
    w(0, "RIFF");
    v.setUint32(4, 36 + n * 2, true);
    w(8, "WAVE");
    w(12, "fmt ");
    v.setUint32(16, 16, true);
    v.setUint16(20, 1, true);
    v.setUint16(22, 1, true);
    v.setUint32(24, sampleRate, true);
    v.setUint32(28, sampleRate * 2, true);
    v.setUint16(32, 2, true);
    v.setUint16(34, 16, true);
    w(36, "data");
    v.setUint32(40, n * 2, true);
    return { audio: new Uint8Array(buf), mimeType: "audio/wav" };
  }
}

let tts: TtsAdapter | null = null;
export function ttsAdapter(): TtsAdapter {
  if (!tts) tts = env.ttsProvider === "elevenlabs" ? new ElevenLabsTts() : new MockTts();
  return tts;
}
