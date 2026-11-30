// Builds word timings from plain text. Used by the demo-data seed and tests,
// never for real recordings.
import type { Word } from "../types";

/**
 * Text may contain pause markers like "[pause 4.5]" (seconds) between words.
 * Words are spaced at `msPerWord` with `gapMs` silence between them.
 */
export function synthWords(text: string, opts: { startMs?: number; msPerWord?: number; gapMs?: number } = {}): Word[] {
  const msPerWord = opts.msPerWord ?? 330;
  const gapMs = opts.gapMs ?? 70;
  let t = opts.startMs ?? 600;
  const out: Word[] = [];
  const parts = text.split(/(\[pause [\d.]+\])/);
  for (const part of parts) {
    const m = part.match(/^\[pause ([\d.]+)\]$/);
    if (m) {
      t += Math.round(parseFloat(m[1]) * 1000);
      continue;
    }
    for (const raw of part.split(/\s+/).filter(Boolean)) {
      const dur = Math.max(160, Math.min(700, msPerWord * (0.6 + raw.length / 12)));
      out.push({ text: raw, startMs: Math.round(t), endMs: Math.round(t + dur), type: "word" });
      t += dur + gapMs;
    }
  }
  return out;
}
