"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "@/client/api";
import { stopPlayback } from "@/client/player";
import { AnswerPlayer, QuoteButton } from "@/components/feedback";
import { DeleteSessionButton } from "@/components/sessions";
import { Card, DemoBadge, ErrorBox, Shell, Thinking } from "@/components/ui";
import { TAG_BY_ID } from "@/lib/analysis/tags";
import type { SessionDetail } from "@/lib/server/dto";
import type { DebriefResult } from "@/lib/server/debrief";

const SPEAKER: Record<string, string> = {
  narration: "From your retelling",
  candidate: "You said",
  interviewer: "Interviewer said",
};

export default function DebriefPage() {
  const { id } = useParams<{ id: string }>();
  const [d, setD] = useState<SessionDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);

  const load = useCallback(async () => {
    try {
      const out = await api<SessionDetail>(`/api/sessions/${id}`);
      setD(out);
      setError(null);
      return out;
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't load the debrief.");
      return null;
    }
  }, [id]);

  const status = (d?.session.result as DebriefResult | null)?.status;
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      const out = await load();
      if (!alive) return;
      const st = (out?.session.result as DebriefResult | null)?.status;
      if (!out || st === "analyzing" || st === "waiting") timer = setTimeout(tick, 2500);
    };
    void tick();
    return () => {
      alive = false;
      clearTimeout(timer);
      stopPlayback();
    };
  }, [load, retrying]);

  if (!d) {
    return (
      <Shell back={{ href: "/", label: "Home" }}>{error ? <ErrorBox message={error} onRetry={load} /> : <Thinking text="Loading your debrief…" />}</Shell>
    );
  }

  const r = (d.session.result ?? { status: "waiting", files: [] }) as DebriefResult;
  const cfg = d.session.config;
  const mode = cfg.debriefMode ?? "speak";
  const attemptsById = new Map(d.attempts.map((a) => [a.id, a]));
  const anchor = d.questions.find((q) => q.position === 0);
  const ownTrack = d.attempts.find((a) => a.questionId === anchor?.id && a.track !== "interviewer");
  const titles = new Map((r.failurePoints ?? []).map((f) => [f.itemId, f.title]));
  const points = d.feedback.filter((f) => f.source === "debrief");

  return (
    <Shell back={{ href: "/", label: "Home" }} wide>
      <div className="mb-1 flex flex-wrap items-center gap-2">
        <h1 className="text-[1.6rem] font-bold leading-tight">Interview debrief</h1>
        {d.session.isDemo && <DemoBadge />}
      </div>
      <p className="mb-4 text-base text-muted">
        {[cfg.role, cfg.company].filter(Boolean).join(" · ") || "Real interview"} ·{" "}
        {mode === "speak" ? "talked through" : mode === "live" ? "recorded live" : "uploaded recording"} ·{" "}
        {new Date(d.session.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}
      </p>

      {(status === "analyzing" || status === "waiting") && (
        <Card className="mb-4">
          <Thinking text={mode === "speak" ? "Listening to your retelling and finding where it slipped…" : "Transcribing the interview and finding where it slipped…"} />
          <p className="mt-2 text-base text-muted">This usually takes under a minute. You can leave this page; the debrief will be here when you come back.</p>
        </Card>
      )}
      {status === "failed" && (
        <div className="mb-4">
          <ErrorBox
            message={r.error ?? "The debrief didn't finish."}
            retryLabel={retrying ? "Retrying…" : "Try the analysis again"}
            onRetry={
              d.session.interviewerAudioDeletedAt
                ? undefined
                : async () => {
                    setRetrying(true);
                    try {
                      await api(`/api/debrief/${id}/analyze`, { method: "POST", json: {} });
                    } catch (e) {
                      setError(e instanceof ApiError ? e.message : "Retry failed.");
                    }
                    setRetrying(false);
                    void load();
                  }
            }
          />
        </div>
      )}

      {status === "complete" && (
        <>
          {r.summary && <p className="mb-4 text-lg leading-relaxed">{r.summary}</p>}

          <Card className="mb-4">
            <h2 className="mb-1 text-xl font-bold">Where it likely slipped</h2>
            <p className="mb-3 text-base text-muted">Best guesses from the evidence. Only the interviewer knows for sure.</p>
            <div className="flex flex-col gap-4">
              {points.map((f) => (
                <article key={f.id} className="flex flex-col gap-2 border-t border-line pt-3 first:border-t-0 first:pt-0" data-testid="failure-point" data-tag={f.tag}>
                  <h3 className="text-lg font-bold">{titles.get(f.id) ?? TAG_BY_ID[f.tag]?.label ?? "Moment to review"}</h3>
                  <p className="text-sm font-semibold uppercase tracking-wide text-muted">{SPEAKER[f.speaker ?? "candidate"] ?? "Quote"}</p>
                  <QuoteButton item={f} attempt={f.attemptId ? attemptsById.get(f.attemptId) : null} />
                  <p className="text-base">{f.why}</p>
                  <p className="text-base">
                    <span className="font-semibold">Try this: </span>
                    {f.fix}
                  </p>
                </article>
              ))}
              {points.length === 0 && <p className="text-base text-muted">Nothing stood out clearly enough to quote. The fixes below still apply.</p>}
            </div>
          </Card>

          {r.fixes && r.fixes.length > 0 && (
            <Card className="mb-4">
              <h2 className="mb-3 text-xl font-bold">Three fixes before the next one</h2>
              <ol className="flex flex-col gap-3" data-testid="fixes">
                {r.fixes.map((fx, i) => (
                  <li key={i} className="flex gap-3">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand text-base font-bold text-white">{i + 1}</span>
                    <span>
                      <span className="block text-lg font-bold">{fx.title}</span>
                      <span className="block text-base">{fx.action}</span>
                      <span className="mt-1 block text-base text-muted">This week: {fx.exercise}</span>
                    </span>
                  </li>
                ))}
              </ol>
            </Card>
          )}

          {r.questions && r.questions.length > 0 && (
            <Card className="mb-4">
              <h2 className="mb-3 text-xl font-bold">Questions they asked</h2>
              <ul className="flex flex-col gap-3">
                {r.questions.map((q) => (
                  <li key={q.questionId} className="flex flex-col gap-2 rounded-xl bg-paper p-3" data-testid="asked-question">
                    <p className="text-lg font-semibold">“{q.text}”</p>
                    {q.wentBadly && <p className="text-sm font-bold uppercase tracking-wide text-warn">Worth practising</p>}
                    {q.hasBefore && <p className="text-sm text-muted">Your real answer is saved, so you’ll see before and after.</p>}
                    <Link
                      href={`/practise/${id}/q/${q.questionId}/again`}
                      className="flex min-h-12 items-center justify-center rounded-xl bg-brand text-base font-semibold text-white"
                      data-testid="practise-now"
                    >
                      Practise this question now
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          {ownTrack?.audioUrl && (
            <Card className="mb-4">
              <h2 className="mb-2 text-lg font-bold">{mode === "speak" ? "Your retelling" : "Your side of the call"}</h2>
              <AnswerPlayer attempt={ownTrack} label={mode === "speak" ? "Play your retelling" : "Play your microphone track"} />
            </Card>
          )}
        </>
      )}

      {mode !== "speak" && (
        <p className="mb-4 rounded-xl bg-good-soft px-3 py-2 text-base text-good" data-testid="retention-note">
          {d.session.interviewerAudioDeletedAt
            ? `Interviewer audio deleted on ${new Date(d.session.interviewerAudioDeletedAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}. Only the quoted lines above are kept.`
            : "The interviewer’s audio will be deleted as soon as the debrief finishes (or within 24 hours if it can’t be analysed)."}
        </p>
      )}

      <div className="mt-4 flex flex-col gap-3">
        <Link href="/progress" className="flex min-h-12 items-center justify-center rounded-xl border border-line bg-card text-base font-semibold">
          See your patterns
        </Link>
        {!d.session.isDemo && <DeleteSessionButton sessionId={id} />}
      </div>
    </Shell>
  );
}
