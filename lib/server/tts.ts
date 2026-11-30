import { createHash } from "node:crypto";
import { ttsAdapter } from "../adapters/tts";
import { env } from "../config";
import { storage } from "../storage";

/**
 * Returns the storage path of the spoken version of `text`, synthesising it on
 * first use. Session-specific lines (questions, follow-ups that may quote the
 * user) live under the session prefix so Delete removes them; generic lines
 * go to a shared cache.
 */
export async function ensureTts(text: string, sessionId?: string): Promise<string> {
  const adapter = ttsAdapter();
  const ext = adapter.id === "mock" ? "wav" : "mp3";
  const hash = createHash("sha256")
    .update(`${adapter.id}|${env.elevenVoiceId}|${env.elevenTtsModel}|${text}`)
    .digest("hex")
    .slice(0, 24);
  const p = sessionId ? `sessions/${sessionId}/tts/${hash}.${ext}` : `tts-cache/${hash}.${ext}`;
  const s = storage();
  if (await s.exists(p)) return p;
  const { audio, mimeType } = await adapter.synthesize(text);
  await s.put(p, audio, mimeType);
  return p;
}

/** Best-effort: returns a signed URL, or null so the client can fall back to speechSynthesis. */
export async function ttsUrl(text: string, sessionId?: string): Promise<string | null> {
  try {
    return await storage().signedDownloadUrl(await ensureTts(text, sessionId), 6 * 3600);
  } catch (e) {
    console.error("[rewind] tts failed", e);
    return null;
  }
}
