// Aligns a quote proposed by the LLM to the exact words in the transcript and
// derives timestamps from the STT word timings. The LLM never supplies times.

import type { Word } from "../types";
import { normToken } from "./lexicons";
import { spokenWords } from "./metrics";

export type Alignment = {
  start: number; // index into spoken words
  end: number; // inclusive
  startMs: number;
  endMs: number;
  /** the quote rebuilt from the transcript words, so it is verbatim */
  text: string;
  score: number;
};

function tokens(s: string): string[] {
  return s
    .split(/\s+/)
    .map(normToken)
    .filter(Boolean);
}

/** Token-level Levenshtein similarity in [0,1]. */
function similarity(a: string[], b: string[]): number {
  const m = a.length;
  const n = b.length;
  if (m === 0 || n === 0) return 0;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return 1 - prev[n] / Math.max(m, n);
}

export function alignQuote(quote: string, allWords: Word[], minScore = 0.75): Alignment | null {
  const words = spokenWords(allWords);
  const q = tokens(quote.replace(/^["'“”‘’]+|["'“”‘’]+$/g, "").replace(/\s*(\.\.\.|…)\s*/g, " "));
  if (q.length === 0 || words.length === 0) return null;
  const t = words.map((w) => normToken(w.text));

  const build = (start: number, end: number, score: number): Alignment => ({
    start,
    end,
    startMs: words[start].startMs,
    endMs: words[end].endMs,
    text: words
      .slice(start, end + 1)
      .map((w) => w.text)
      .join(" ")
      .trim(),
    score,
  });

  // 1) exact contiguous match
  outer: for (let i = 0; i + q.length <= t.length; i++) {
    for (let k = 0; k < q.length; k++) if (t[i + k] !== q[k]) continue outer;
    return build(i, i + q.length - 1, 1);
  }

  // 2) fuzzy: windows of length |q|-2 .. |q|+2, anchored where at least one token matches
  let best: Alignment | null = null;
  const qset = new Set(q);
  for (let i = 0; i < t.length; i++) {
    if (!qset.has(t[i])) continue;
    for (let len = Math.max(1, q.length - 2); len <= q.length + 2; len++) {
      const end = i + len - 1;
      if (end >= t.length) break;
      const score = similarity(q, t.slice(i, end + 1));
      if (!best || score > best.score) best = build(i, end, score);
    }
  }
  if (best && best.score >= minScore) return best;
  return null;
}

/** Picks a quote window of up to `maxWords` around word range [start,end]. */
export function windowAround(allWords: Word[], start: number, end: number, before = 3, after = 3, maxWords = 18) {
  const words = spokenWords(allWords);
  if (words.length === 0) return null;
  let s = Math.max(0, start - before);
  let e = Math.min(words.length - 1, end + after);
  if (e - s + 1 > maxWords) e = s + maxWords - 1;
  if (s > e) s = e;
  return {
    start: s,
    end: e,
    startMs: words[s].startMs,
    endMs: words[e].endMs,
    text: words
      .slice(s, e + 1)
      .map((w) => w.text)
      .join(" "),
  };
}

/** Transcript with [m:ss] markers every sentence-ish chunk, for LLM prompts. */
export function transcriptWithMarkers(allWords: Word[], everyMs = 8000): string {
  const words = spokenWords(allWords);
  let out = "";
  let lastMark = -Infinity;
  for (const w of words) {
    if (w.startMs - lastMark >= everyMs) {
      out += `${out ? "\n" : ""}[${fmtTime(w.startMs)}] `;
      lastMark = w.startMs;
    }
    out += w.text + " ";
  }
  return out.trim();
}

export function fmtTime(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
