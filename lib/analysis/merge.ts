// Merges two separately transcribed tracks (interviewer tab audio + candidate
// mic) into one speaker-labelled timeline.

import type { Word } from "../types";
import { spokenWords } from "./metrics";

export type Speaker = "interviewer" | "candidate";
export type SpeakerWord = Word & { speaker: Speaker };
export type Turn = { speaker: Speaker; startMs: number; endMs: number; text: string; words: SpeakerWord[] };

export function groupTurns(words: SpeakerWord[], sameSpeakerGapMs = 4000): Turn[] {
  const turns: Turn[] = [];
  for (const w of words) {
    const last = turns[turns.length - 1];
    if (last && last.speaker === w.speaker && w.startMs - last.endMs <= sameSpeakerGapMs) {
      last.words.push(w);
      last.endMs = Math.max(last.endMs, w.endMs);
      last.text += " " + w.text;
    } else {
      turns.push({ speaker: w.speaker, startMs: w.startMs, endMs: w.endMs, text: w.text, words: [w] });
    }
  }
  return turns;
}

export function mergeTracks(
  tracks: { speaker: Speaker; words: Word[]; offsetMs: number }[],
  sameSpeakerGapMs = 4000,
): { words: SpeakerWord[]; turns: Turn[] } {
  const all: SpeakerWord[] = tracks
    .flatMap((t) =>
      spokenWords(t.words).map((w) => ({
        ...w,
        startMs: w.startMs + t.offsetMs,
        endMs: w.endMs + t.offsetMs,
        speaker: t.speaker,
      })),
    )
    .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  return { words: all, turns: groupTurns(all, sameSpeakerGapMs) };
}

/** Diarised single-file transcripts: map provider speaker ids onto roles. */
export function labelDiarised(words: Word[], interviewerSpeakerId: string): SpeakerWord[] {
  return spokenWords(words).map((w) => ({
    ...w,
    speaker: w.speaker === interviewerSpeakerId ? "interviewer" : "candidate",
  }));
}

/** Silences by the interviewer right after a candidate turn ends ("then he went quiet"). */
export function interviewerSilences(turns: Turn[], minMs = 3000) {
  const out: { afterCandidateTurnEndMs: number; durationMs: number }[] = [];
  for (let i = 0; i < turns.length - 1; i++) {
    if (turns[i].speaker === "candidate" && turns[i + 1].speaker === "interviewer") {
      const gap = turns[i + 1].startMs - turns[i].endMs;
      if (gap >= minMs) out.push({ afterCandidateTurnEndMs: turns[i].endMs, durationMs: gap });
    }
  }
  return out;
}

export function turnsToScript(turns: Turn[], fmt: (ms: number) => string): string {
  return turns
    .map((t) => `[${fmt(t.startMs)}] ${t.speaker === "interviewer" ? "INTERVIEWER" : "CANDIDATE"}: ${t.text}`)
    .join("\n");
}
