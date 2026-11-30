// Delivery metrics computed deterministically from word-level timestamps.
// The LLM never computes these numbers.

import type { DeliveryMetrics, Occurrence, Pause, Word } from "../types";
import {
  APOLOGY_PHRASES,
  DISFLUENCY_SOUNDS,
  FILLER_PHRASES,
  FILLER_WORDS,
  HEDGE_PHRASES,
  I_WORDS,
  KIND_OF_NOUN_PREV,
  LIKE_NON_FILLER_PREV,
  MINIMISER_PHRASES,
  WE_WORDS,
  YOU_KNOW_NON_FILLER_PREV,
  isNumberToken,
  normToken,
} from "./lexicons";

export type MetricsOptions = {
  pauseThresholdMs: number;
  durationMs?: number;
  /** whether the STT provider kept um/uh in the transcript */
  fillersPreserved?: boolean;
};

/** Only spoken words (drops audio events and empty tokens). */
export function spokenWords(words: Word[]): Word[] {
  return words.filter((w) => (w.type ?? "word") === "word" && normToken(w.text) !== "");
}

function occ(words: Word[], start: number, end: number): Occurrence {
  return {
    text: words
      .slice(start, end + 1)
      .map((w) => w.text)
      .join(" "),
    startMs: words[start].startMs,
    endMs: words[end].endMs,
    wordIndex: start,
    wordEnd: end,
  };
}

/**
 * Finds phrase matches, longest phrase first, never reusing a token.
 * `accept(start, phrase)` can veto a match based on context.
 */
function matchPhrases(
  toks: string[],
  words: Word[],
  phrases: string[][],
  accept: (start: number, phrase: string[]) => boolean = () => true,
): Occurrence[] {
  const sorted = [...phrases].sort((a, b) => b.length - a.length);
  const used = new Array(toks.length).fill(false);
  const out: Occurrence[] = [];
  for (const phrase of sorted) {
    for (let i = 0; i + phrase.length <= toks.length; i++) {
      let ok = true;
      for (let k = 0; k < phrase.length; k++) {
        if (used[i + k] || toks[i + k] !== phrase[k]) {
          ok = false;
          break;
        }
      }
      if (!ok || !accept(i, phrase)) continue;
      for (let k = 0; k < phrase.length; k++) used[i + k] = true;
      out.push(occ(words, i, i + phrase.length - 1));
    }
  }
  return out.sort((a, b) => a.wordIndex - b.wordIndex);
}

export function findFillers(words: Word[]): Occurrence[] {
  const toks = words.map((w) => normToken(w.text));
  const out: Occurrence[] = [];
  const used = new Array(toks.length).fill(false);

  // multi-token fillers first
  for (const o of matchPhrases(toks, words, FILLER_PHRASES, (i, phrase) => {
    if (phrase[0] === "you" && i > 0 && YOU_KNOW_NON_FILLER_PREV.has(toks[i - 1])) return false;
    // "you know what/how/the" at the very start of a clause is still a filler, keep it simple
    return true;
  })) {
    for (let k = o.wordIndex; k <= o.wordEnd; k++) used[k] = true;
    out.push(o);
  }

  toks.forEach((t, i) => {
    if (used[i]) return;
    if (FILLER_WORDS.has(t)) {
      out.push(occ(words, i, i));
      return;
    }
    if (t === "like") {
      const prev = i > 0 ? toks[i - 1] : "";
      const next = i + 1 < toks.length ? toks[i + 1] : "";
      if (LIKE_NON_FILLER_PREV.has(prev) || next === "to") return;
      out.push(occ(words, i, i));
    }
  });
  return out.sort((a, b) => a.wordIndex - b.wordIndex);
}

export function findPauses(words: Word[], thresholdMs: number): { items: Pause[]; timeToFirstWordMs: number | null } {
  const items: Pause[] = [];
  if (words.length === 0) return { items, timeToFirstWordMs: null };
  const first = words[0].startMs;
  if (first >= thresholdMs) {
    items.push({ startMs: 0, endMs: first, durationMs: first, afterWordIndex: -1, position: "start" });
  }
  for (let i = 0; i < words.length - 1; i++) {
    const gap = words[i + 1].startMs - words[i].endMs;
    if (gap >= thresholdMs) {
      items.push({
        startMs: words[i].endMs,
        endMs: words[i + 1].startMs,
        durationMs: gap,
        afterWordIndex: i,
        position: "mid",
      });
    }
  }
  return { items, timeToFirstWordMs: first };
}

export function computeMetrics(allWords: Word[], opts: MetricsOptions): DeliveryMetrics {
  const words = spokenWords(allWords);
  const toks = words.map((w) => normToken(w.text));
  const fillersPreserved = opts.fillersPreserved ?? true;

  const speakingMs = words.length ? Math.max(0, words[words.length - 1].endMs - words[0].startMs) : 0;
  const durationMs = opts.durationMs ?? (words.length ? words[words.length - 1].endMs : 0);
  const wpm = speakingMs >= 5000 && words.length >= 5 ? Math.round((words.length / speakingMs) * 60000) : null;

  const fillerOcc = findFillers(words);
  const byWord: Record<string, number> = {};
  for (const f of fillerOcc) {
    const key = f.text
      .split(" ")
      .map(normToken)
      .join(" ");
    byWord[key] = (byWord[key] ?? 0) + 1;
  }
  const minutes = speakingMs > 0 ? speakingMs / 60000 : 0;

  const { items: pauseItems, timeToFirstWordMs } = findPauses(words, opts.pauseThresholdMs);
  const midPauses = pauseItems.filter((p) => p.position === "mid");

  const hedges = matchPhrases(toks, words, HEDGE_PHRASES, (i, phrase) => {
    if ((phrase[0] === "kind" || phrase[0] === "sort") && phrase.length === 2) {
      return !(i > 0 && KIND_OF_NOUN_PREV.has(toks[i - 1]));
    }
    return true;
  });
  const apologies = matchPhrases(toks, words, APOLOGY_PHRASES);
  const minimisers = matchPhrases(toks, words, MINIMISER_PHRASES, (i, phrase) => {
    // "not only ... but also" is not minimising
    if (phrase.length === 1 && phrase[0] === "only" && i > 0 && toks[i - 1] === "not") return false;
    return true;
  });

  let iCount = 0;
  let weCount = 0;
  const weOcc: Occurrence[] = [];
  toks.forEach((t, i) => {
    if (I_WORDS.has(t)) iCount++;
    else if (WE_WORDS.has(t)) {
      weCount++;
      weOcc.push(occ(words, i, i));
    }
  });

  const numberOcc: Occurrence[] = [];
  toks.forEach((t, i) => {
    if (isNumberToken(t)) numberOcc.push(occ(words, i, i));
  });

  return {
    durationMs,
    wordCount: words.length,
    speakingMs,
    wpm,
    fillers: {
      count: fillerOcc.length,
      perMin: minutes > 0 ? Math.round((fillerOcc.length / minutes) * 10) / 10 : 0,
      byWord,
      occurrences: fillerOcc,
      preserved: fillersPreserved,
    },
    pauses: {
      thresholdMs: opts.pauseThresholdMs,
      count: midPauses.length,
      longestMs: midPauses.reduce((m, p) => Math.max(m, p.durationMs), 0),
      items: pauseItems,
      timeToFirstWordMs,
    },
    hedges: { count: hedges.length, occurrences: hedges },
    apologies: { count: apologies.length, occurrences: apologies },
    pronouns: {
      i: iCount,
      we: weCount,
      iRatio: iCount + weCount > 0 ? Math.round((iCount / (iCount + weCount)) * 100) / 100 : null,
      weOccurrences: weOcc,
    },
    minimisers: { count: minimisers.length, occurrences: minimisers },
    numbers: { count: numberOcc.length, hasNumber: numberOcc.length > 0, occurrences: numberOcc },
  };
}

/** True when a filler occurrence is a pure sound (um/uh) — those depend on the STT keeping them. */
export function isDisfluencySound(o: Occurrence): boolean {
  return DISFLUENCY_SOUNDS.has(normToken(o.text));
}

/**
 * Finds the window (default 10 s) with the most occurrences — used to quote
 * the densest filler cluster.
 */
export function densestWindow(occs: Occurrence[], windowMs = 10000): Occurrence[] {
  let best: Occurrence[] = [];
  for (let i = 0; i < occs.length; i++) {
    const group = occs.filter((o) => o.startMs >= occs[i].startMs && o.startMs < occs[i].startMs + windowMs);
    if (group.length > best.length) best = group;
  }
  return best;
}
