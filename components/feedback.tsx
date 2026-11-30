"use client";

import { useEffect, useMemo, useState } from "react";
import { onPlayback, playSegment, stopPlayback, unlockAudio } from "@/client/player";
import { normToken, FILLER_WORDS } from "@/lib/analysis/lexicons";
import { TAG_BY_ID } from "@/lib/analysis/tags";
import type { AttemptDTO, FeedbackDTO } from "@/lib/server/dto";
import type { DeliveryMetrics, Word } from "@/lib/types";
import { fmtClock } from "./ui";

// ------------------------------------------------------------ shared playback state
type Playing = { key: string; positionMs: number } | null;
let playingKey: string | null = null;
const subs = new Set<(p: Playing) => void>();
function publish(p: Playing) {
  subs.forEach((s) => s(p));
}
onPlayback(({ playing, positionMs }) => publish(playing && playingKey ? { key: playingKey, positionMs } : null));

export function usePlaying(): Playing {
  const [p, setP] = useState<Playing>(null);
  useEffect(() => {
    subs.add(setP);
    return () => {
      subs.delete(setP);
    };
  }, []);
  return p;
}

/**
 * Plays part of an attempt's recording; clip offsets handle segments of longer tracks.
 * Resolves true if it played to the end, false if stopped.
 */
export async function playAttempt(
  a: Pick<AttemptDTO, "id" | "audioUrl" | "clipStartMs" | "clipEndMs" | "durationMs">,
  startMs = 0,
  endMs?: number,
): Promise<boolean> {
  if (!a.audioUrl) return false;
  unlockAudio();
  const off = a.clipStartMs ?? 0;
  playingKey = a.id;
  const quote = endMs !== undefined;
  const end = quote ? endMs + off : (a.clipEndMs ?? undefined);
  try {
    return await playSegment(a.audioUrl, startMs + off, end, quote ? 300 : 0);
  } catch {
    return false;
  }
}

// ------------------------------------------------------------ quote button
export function QuoteButton({ item, attempt }: { item: Pick<FeedbackDTO, "quote" | "startMs" | "endMs" | "id">; attempt?: AttemptDTO | null }) {
  const playing = usePlaying();
  const off = attempt?.clipStartMs ?? 0;
  const active = playing && attempt && playing.key === attempt.id && playing.positionMs >= item.startMs + off - 400 && playing.positionMs <= item.endMs + off + 700;
  const canPlay = Boolean(attempt?.audioUrl);
  return (
    <button
      type="button"
      data-testid="quote"
      data-start-ms={item.startMs + off}
      disabled={!canPlay}
      onClick={() => attempt && playAttempt(attempt, item.startMs, item.endMs)}
      title={canPlay ? "Play this moment" : "No audio for this session"}
      className={`group flex w-full items-start gap-3 rounded-xl border-l-4 px-3 py-2 text-left ${active ? "border-brand bg-brand-soft" : "border-line bg-paper"}`}
    >
      <span className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${canPlay ? "bg-brand text-white" : "bg-line text-muted"}`} aria-hidden>
        ▶
      </span>
      <span className="flex-1">
        <span className="block text-lg italic leading-snug">“{item.quote}”</span>
        <span className="block text-sm font-semibold text-muted">
          at {fmtClock(item.startMs)}
          {!canPlay && " · no audio"}
        </span>
      </span>
    </button>
  );
}

// ------------------------------------------------------------ feedback card
const SEVERITY: Record<string, string> = { high: "bg-bad-soft text-bad", medium: "bg-warn-soft text-warn", low: "bg-brand-soft text-brand" };

export function FeedbackCard({ item, attempt }: { item: FeedbackDTO; attempt?: AttemptDTO | null }) {
  const strength = item.kind === "strength";
  const label = strength ? "What worked" : (TAG_BY_ID[item.tag]?.label ?? item.tag);
  return (
    <article data-testid="feedback-item" data-tag={item.tag} className="flex flex-col gap-2 rounded-2xl border border-line bg-card p-3">
      <div className="flex items-center gap-2">
        <span className={`rounded-full px-2 py-0.5 text-xs font-bold uppercase tracking-wide ${strength ? "bg-good-soft text-good" : SEVERITY[item.severity] ?? SEVERITY.low}`}>
          {label}
        </span>
        <span className="text-xs uppercase tracking-wide text-muted">{item.source === "delivery" ? "delivery · measured" : item.dimension}</span>
      </div>
      <QuoteButton item={item} attempt={attempt} />
      <p className="text-base">
        <span className="font-semibold">Why it matters: </span>
        {item.why}
      </p>
      <p className="text-base">
        <span className="font-semibold">{strength ? "Keep it: " : "Try this: "}</span>
        {item.fix}
      </p>
    </article>
  );
}

// ------------------------------------------------------------ transcript
export function TranscriptView({ attempt, items }: { attempt: AttemptDTO; items: FeedbackDTO[] }) {
  const playing = usePlaying();
  const words = useMemo(() => attempt.words.filter((w) => (w.type ?? "word") === "word"), [attempt.words]);
  const threshold = attempt.metrics?.pauses.thresholdMs ?? 3000;
  const off = attempt.clipStartMs ?? 0;
  const pos = playing?.key === attempt.id ? playing.positionMs - off : null;
  const quoted = (w: Word) => items.some((i) => w.startMs >= i.startMs && w.endMs <= i.endMs + 1);
  if (words.length === 0) return <p className="text-base text-muted">No transcript.</p>;
  return (
    <p className="text-[1.05rem] leading-8" data-testid="transcript">
      {words.map((w, i) => {
        const gap = i > 0 ? w.startMs - words[i - 1].endMs : 0;
        const filler = FILLER_WORDS.has(normToken(w.text));
        const now = pos !== null && pos >= w.startMs - 50 && pos <= w.endMs + 50;
        return (
          <span key={i}>
            {gap >= threshold && (
              <span className="mx-1 rounded-md bg-warn-soft px-1.5 py-0.5 text-sm font-semibold text-warn" title="Long pause">
                ⏸ {(gap / 1000).toFixed(1)} s
              </span>
            )}
            <span
              onClick={() => attempt.audioUrl && playAttempt(attempt, w.startMs)}
              className={`${filler ? "underline decoration-warn decoration-2 underline-offset-4" : ""} ${quoted(w) ? "bg-brand-soft" : ""} ${now ? "rounded bg-brand text-white" : ""} ${attempt.audioUrl ? "cursor-pointer" : ""}`}
            >
              {w.text}
            </span>{" "}
          </span>
        );
      })}
    </p>
  );
}

// ------------------------------------------------------------ metrics
export function MetricsRow({ m }: { m: DeliveryMetrics }) {
  const cells: [string, string][] = [
    ["Length", fmtClock(m.durationMs)],
    ["Fillers", m.fillers.preserved ? String(m.fillers.count) : `${m.fillers.count}*`],
    ["Longest pause", m.pauses.longestMs ? `${(m.pauses.longestMs / 1000).toFixed(1)} s` : "none"],
    ["“I” / “we”", `${m.pronouns.i} / ${m.pronouns.we}`],
    ["Numbers", String(m.numbers.count)],
    ["Hedges", String(m.hedges.count)],
    ["Minimisers", String(m.minimisers.count)],
    ["Pace", m.wpm ? `${m.wpm} wpm` : "n/a"],
  ];
  return (
    <dl className="grid grid-cols-4 gap-2 text-center" data-testid="metrics">
      {cells.map(([k, v]) => (
        <div key={k} className="rounded-lg bg-paper px-1 py-2">
          <dt className="text-[0.7rem] font-semibold uppercase leading-tight tracking-wide text-muted">{k}</dt>
          <dd className="text-base font-bold">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

// ------------------------------------------------------------ full-answer player
export function AnswerPlayer({ attempt, label }: { attempt: AttemptDTO; label?: string }) {
  const playing = usePlaying();
  const isPlaying = playing?.key === attempt.id;
  const dur = attempt.clipEndMs && attempt.clipStartMs != null ? attempt.clipEndMs - attempt.clipStartMs : (attempt.durationMs ?? 0);
  if (!attempt.audioUrl) return <p className="text-sm text-muted">{label ?? "Answer"} · no audio</p>;
  return (
    <button
      type="button"
      onClick={() => (isPlaying ? stopPlayback() : playAttempt(attempt))}
      className="flex min-h-12 items-center gap-3 rounded-xl border border-line bg-card px-3 text-base font-semibold"
    >
      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-brand text-white" aria-hidden>
        {isPlaying ? "■" : "▶"}
      </span>
      {label ?? "Play answer"} · {isPlaying && playing ? `${fmtClock(playing.positionMs - (attempt.clipStartMs ?? 0))} / ` : ""}
      {fmtClock(dur)}
    </button>
  );
}

export function FillersNotice() {
  return (
    <p className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn">
      * Your speech provider removed “um” and “uh” from the transcript, so those aren’t counted. Word fillers like “basically” and “matlab” still are.
    </p>
  );
}
