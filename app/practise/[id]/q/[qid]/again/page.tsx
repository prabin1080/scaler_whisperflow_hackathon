"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError } from "@/client/api";
import { sendAnswer } from "@/client/outbox";
import { sayLine, stopPlayback, unlockAudio } from "@/client/player";
import type { Recording } from "@/client/recorder";
import { useRecorder } from "@/client/useRecorder";
import { AnswerPlayer, FeedbackCard, FillersNotice, playAttempt } from "@/components/feedback";
import { DeltaTable, TagChanges } from "@/components/deltas";
import { Card, DemoBadge, ErrorBox, MicButton, MicHelp, PrimaryButton, RecordingIndicator, Shell, Thinking } from "@/components/ui";
import { computeDeltas } from "@/lib/analysis/deltas";
import type { AttemptDTO, SessionDetail } from "@/lib/server/dto";
import type { AnswerResult } from "@/lib/server/answers";

const LIMIT_STOP_LINE = "Thanks, let's leave it there.";
const SEV = { high: 0, medium: 1, low: 2 } as Record<string, number>;

type Phase = "loading" | "ready" | "asking" | "recording" | "uploading" | "analysing" | "result" | "error";

export default function SayItAgainPage() {
  const { id, qid } = useParams<{ id: string; qid: string }>();
  const [d, setD] = useState<SessionDetail | null>(null);
  const [phase, setPhase] = useState<Phase>("loading");
  const [error, setError] = useState<{ message: string; retryWith?: { rec: Recording; interrupted: boolean } } | null>(null);
  const [latestId, setLatestId] = useState<string | null>(null);
  const stopLineUrl = useRef<string | null>(null);

  const load = useCallback(async () => {
    const out = await api<SessionDetail>(`/api/sessions/${id}?tts=1`);
    setD(out);
    return out;
  }, [id]);

  useEffect(() => {
    let alive = true;
    api<SessionDetail>(`/api/sessions/${id}?tts=1`)
      .then((out) => {
        if (!alive) return;
        setD(out);
        setPhase("ready");
      })
      .catch((e) => {
        if (!alive) return;
        setError({ message: e instanceof ApiError ? e.message : "Couldn't load this question." });
        setPhase("error");
      });
    api<{ url: string | null }>("/api/tts", { method: "POST", json: { text: LIMIT_STOP_LINE } })
      .then((r) => (stopLineUrl.current = r.url))
      .catch(() => undefined);
    return () => {
      alive = false;
      stopPlayback();
    };
  }, [id]);

  const question = d?.questions.find((q) => q.id === qid) ?? null;
  const attempts = useMemo(
    () => (d?.attempts ?? []).filter((a) => a.questionId === qid && a.status !== "failed").sort((a, b) => a.attemptNo - b.attemptNo),
    [d, qid],
  );
  const itemsFor = useCallback((a: AttemptDTO | undefined) => (a ? (d?.feedback ?? []).filter((f) => f.attemptId === a.id) : []), [d]);

  // "after" is the attempt we just recorded; "before" is the one right before it.
  const afterIdx = latestId ? attempts.findIndex((a) => a.id === latestId) : -1;
  const after = afterIdx >= 0 ? attempts[afterIdx] : undefined;
  const before = afterIdx > 0 ? attempts[afterIdx - 1] : afterIdx === -1 ? attempts[attempts.length - 1] : undefined;
  const limitS = d?.session.config.answerLimitS ?? 90;

  // Poll until the new attempt is analysed.
  useEffect(() => {
    if (phase !== "analysing" || !latestId) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    let polls = 0;
    const tick = async () => {
      polls++;
      const out = await load().catch(() => null);
      if (!alive) return;
      const a = out?.attempts.find((x) => x.id === latestId);
      if (a?.status === "analyzed") return setPhase("result");
      if (polls === 8) api(`/api/attempts/${latestId}/analyze`, { method: "POST" }).catch(() => undefined);
      timer = setTimeout(tick, 2000);
    };
    timer = setTimeout(tick, 1200);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [phase, latestId, load]);

  const submit = useCallback(
    async (r: Recording, interrupted: boolean) => {
      setPhase("uploading");
      setError(null);
      try {
        const res = await sendAnswer<AnswerResult>(r.blob, r.mime, {
          sessionId: id,
          questionId: qid,
          clientId: r.id, // stable per recording, so retries are idempotent
          durationMs: r.durationMs,
          interrupted,
          retake: true,
        });
        setLatestId(res.attemptId);
        await load();
        setPhase("analysing");
      } catch (e) {
        const err = e instanceof ApiError ? e : null;
        setError({ message: err?.message ?? "That answer didn't go through.", retryWith: err?.retryable !== false ? { rec: r, interrupted } : undefined });
        setPhase("ready");
      }
    },
    [id, qid, load],
  );

  const rec = useRecorder({
    limitMs: limitS * 1000,
    onLimit: (r) => {
      void sayLine(LIMIT_STOP_LINE, stopLineUrl.current);
      void submit(r, true);
    },
  });

  async function onMic() {
    unlockAudio();
    if (rec.state === "recording") {
      const r = await rec.stop();
      if (r) await submit(r, false);
      return;
    }
    stopPlayback();
    setError(null);
    if (await rec.start()) setPhase("recording");
  }

  if (phase === "loading") {
    return (
      <Shell back={{ href: `/practise/${id}/report`, label: "Report" }}>
        <Thinking text="Loading…" />
      </Shell>
    );
  }
  if (phase === "error" || !d || !question) {
    return (
      <Shell back={{ href: "/", label: "Home" }}>
        <ErrorBox message={error?.message ?? "This question no longer exists."} />
      </Shell>
    );
  }

  const backHref = d.session.kind === "debrief" ? `/debrief/${id}` : `/practise/${id}/report`;
  const backLabel = d.session.kind === "debrief" ? "Debrief" : "Report";

  // ---------------------------------------------------------------- result
  if (phase === "result" && after) {
    const tagsBefore = itemsFor(before).filter((f) => f.kind === "issue").map((f) => f.tag);
    const tagsAfter = itemsFor(after).filter((f) => f.kind === "issue").map((f) => f.tag);
    const cmp = before?.metrics && after.metrics ? computeDeltas(before.metrics, after.metrics, tagsBefore, tagsAfter) : null;
    const afterItems = itemsFor(after).sort((a, b) => (a.kind === "strength" ? 1 : 0) - (b.kind === "strength" ? 1 : 0) || (SEV[a.severity] ?? 3) - (SEV[b.severity] ?? 3));
    const analysis = (after.analysis ?? {}) as { contentStatus?: string; betterOutline?: string[] };
    return (
      <Shell back={{ href: backHref, label: backLabel }} wide>
        <p className="text-sm font-bold uppercase tracking-wide text-muted">Say it again · try {after.attemptNo}</p>
        <h1 className="mb-4 text-[1.45rem] font-bold leading-snug">{question.text}</h1>

        {before && <BeforeAfter before={before} after={after} />}

        {cmp && (
          <Card className="mt-4">
            <h2 className="mb-3 text-xl font-bold">What changed</h2>
            <DeltaTable deltas={cmp.deltas} />
            <TagChanges resolved={cmp.resolved} still={cmp.stillPresent} fresh={cmp.newIssues} />
          </Card>
        )}
        {!before && (
          <Card className="mt-4">
            <p className="text-base">This is your first recorded answer to this question, so there’s nothing to compare yet. Try it once more to see the difference.</p>
            <div className="mt-3">
              <AnswerPlayer attempt={after} label="Your answer" />
            </div>
          </Card>
        )}
        {after.fillersPreserved === false && <div className="mt-4"><FillersNotice /></div>}

        <div className="mt-4 flex flex-col gap-3">
          {analysis.contentStatus === "failed" && <ErrorBox message="Content feedback didn't finish this time. The measured changes above are still accurate." />}
          {afterItems.map((f) => (
            <FeedbackCard key={f.id} item={f} attempt={after} />
          ))}
          {afterItems.length === 0 && <p className="text-base text-muted">No issues found in this answer. Nicely done.</p>}
        </div>

        <div className="mt-6 flex flex-col gap-3">
          <PrimaryButton
            onClick={() => {
              setLatestId(null);
              setPhase("ready");
            }}
            data-testid="try-again"
          >
            Say it again
          </PrimaryButton>
          <Link href={backHref} className="flex min-h-12 items-center justify-center rounded-xl border border-line bg-card text-base font-semibold">
            Back to {backLabel.toLowerCase()}
          </Link>
        </div>
      </Shell>
    );
  }

  // ---------------------------------------------------------------- record
  const focus = itemsFor(before)
    .filter((f) => f.kind === "issue")
    .sort((a, b) => (SEV[a.severity] ?? 3) - (SEV[b.severity] ?? 3))
    .filter((f, i, arr) => arr.findIndex((x) => x.tag === f.tag) === i)
    .slice(0, 3);
  const recording = rec.state === "recording";

  return (
    <Shell back={{ href: backHref, label: backLabel }}>
      <div className="flex flex-1 flex-col">
        <div className="flex items-center gap-2">
          <p className="text-sm font-bold uppercase tracking-wide text-muted">Say it again</p>
          {d.session.isDemo && <DemoBadge />}
        </div>
        <h1 className="text-[1.5rem] font-bold leading-snug" data-testid="question-text">
          {question.text}
        </h1>
        <button
          type="button"
          className="mt-1 min-h-10 self-start text-base font-semibold text-brand underline disabled:opacity-40"
          disabled={recording || phase === "uploading"}
          onClick={async () => {
            unlockAudio();
            setPhase("asking");
            await sayLine(question.text, question.ttsUrl);
            setPhase((p) => (p === "asking" ? "ready" : p));
          }}
        >
          Hear the question
        </button>

        {focus.length > 0 && (
          <Card className="mt-3">
            <p className="mb-2 text-base font-bold">This time, try to:</p>
            <ul className="flex flex-col gap-2 text-base">
              {focus.map((f) => (
                <li key={f.id}>• {f.fix}</li>
              ))}
            </ul>
          </Card>
        )}

        <div className="mt-4 flex flex-col gap-3">
          {error && (
            <ErrorBox message={error.message} onRetry={error.retryWith ? () => void submit(error.retryWith!.rec, error.retryWith!.interrupted) : undefined} />
          )}
          {rec.micError && <MicHelp error={rec.micError} onRetry={onMic} />}
        </div>

        <div className="mt-auto flex flex-col items-center gap-4 pb-4 pt-8">
          {phase === "asking" && <Thinking text="Interviewer is speaking…" />}
          {phase === "uploading" && <Thinking text="Uploading your answer…" />}
          {phase === "analysing" && <Thinking text="Comparing with your last try…" />}
          {recording && <RecordingIndicator elapsedMs={rec.elapsedMs} limitMs={limitS * 1000} />}
          <MicButton
            recording={recording}
            busy={phase === "uploading" || phase === "analysing" || rec.state === "starting" || rec.state === "stopping"}
            onClick={onMic}
            label={recording ? "Tap when you’re done" : "Tap to answer again"}
          />
        </div>
      </div>
    </Shell>
  );
}

// ------------------------------------------------------------------ pieces

function BeforeAfter({ before, after }: { before: AttemptDTO; after: AttemptDTO }) {
  const [seq, setSeq] = useState<"idle" | "before" | "after">("idle");
  const run = useRef(0);
  async function playBoth() {
    const my = ++run.current;
    setSeq("before");
    const ok = await playAttempt(before);
    if (my !== run.current) return;
    if (!ok && before.audioUrl) return setSeq("idle");
    setSeq("after");
    await playAttempt(after);
    if (my === run.current) setSeq("idle");
  }
  const noAudio = !before.audioUrl && !after.audioUrl;
  return (
    <Card>
      <div className="flex flex-col gap-3">
        <button
          type="button"
          data-testid="play-before-after"
          disabled={noAudio}
          onClick={() => {
            if (seq !== "idle") {
              run.current++;
              stopPlayback();
              setSeq("idle");
            } else void playBoth();
          }}
          className="flex min-h-14 items-center justify-center gap-3 rounded-xl bg-brand px-4 text-lg font-semibold text-white disabled:opacity-40"
        >
          <span aria-hidden>{seq === "idle" ? "▶" : "■"}</span>
          {seq === "idle" ? "Play before → after" : seq === "before" ? "Playing before…" : "Playing after…"}
        </button>
        <div className="grid grid-cols-2 gap-2">
          <div className={`rounded-xl p-1 ${seq === "before" ? "ring-2 ring-brand" : ""}`}>
            <AnswerPlayer attempt={before} label="Before" />
          </div>
          <div className={`rounded-xl p-1 ${seq === "after" ? "ring-2 ring-brand" : ""}`}>
            <AnswerPlayer attempt={after} label="After" />
          </div>
        </div>
        {!before.audioUrl && <p className="text-sm text-muted">The earlier answer has no audio (demo data), so only “after” plays.</p>}
      </div>
    </Card>
  );
}
