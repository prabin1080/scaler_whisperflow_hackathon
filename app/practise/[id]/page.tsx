"use client";

import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError } from "@/client/api";
import { resumeAnswers, sendAnswer } from "@/client/outbox";
import { sayLine, stopPlayback, unlockAudio } from "@/client/player";
import type { Recording } from "@/client/recorder";
import { useRecorder } from "@/client/useRecorder";
import { ErrorBox, MicButton, MicHelp, PrimaryButton, RecordingIndicator, SecondaryButton, Shell, Thinking } from "@/components/ui";
import type { QuestionDTO, SessionDetail } from "@/lib/server/dto";
import type { AnswerResult } from "@/lib/server/answers";

const INTERRUPT_LINE = "Let me stop you there. In one line, what was the outcome?";

type Step = { question: QuestionDTO; main: QuestionDTO; index: number };
type Phase = "loading" | "intro" | "asking" | "ready" | "recording" | "thinking" | "finishing" | "error";

/** Works out where the interview is from what the server has stored. */
function nextStep(d: SessionDetail): Step | null {
  const mains = d.questions.filter((q) => q.kind === "main").sort((a, b) => a.position - b.position);
  const answered = (qid: string) => d.attempts.find((a) => a.questionId === qid && a.attemptNo === 1 && a.status !== "failed");
  for (const [index, main] of mains.entries()) {
    const a = answered(main.id);
    if (!a) return { question: main, main, index };
    const child = d.questions.find((q) => q.parentQuestionId === main.id);
    const turn = (a.analysis?.turn as { type?: string } | undefined)?.type;
    if (child && (turn === "followup" || turn === "interrupt") && !answered(child.id)) return { question: child, main, index };
  }
  return null;
}

export default function InterviewPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [detail, setDetail] = useState<SessionDetail | null>(null);
  const [step, setStep] = useState<Step | null>(null);
  const [phase, setPhase] = useState<Phase>("loading");
  // retryWith: the recording to resend if the user taps Retry
  const [error, setError] = useState<{ message: string; retryWith?: { rec: Recording; step: Step } } | null>(null);
  const [thinkingText, setThinkingText] = useState("Interviewer is noting that down…");
  const stepRef = useRef<Step | null>(null);
  useEffect(() => {
    stepRef.current = step;
  }, [step]);
  const interruptedRef = useRef<Set<string>>(new Set());
  // upload of an answer that was cut off at the time limit (runs in parallel)
  const cutOffUpload = useRef<Promise<unknown> | null>(null);
  const limitMs = (detail?.session.config.answerLimitS ?? 90) * 1000;

  const load = useCallback(async () => {
    const d = await api<SessionDetail>(`/api/sessions/${id}?tts=1`);
    setDetail(d);
    return d;
  }, [id]);

  const ask = useCallback(async (s: Step, d: SessionDetail | null) => {
    setStep(s);
    setPhase("asking");
    const isInterrupt = s.question.kind === "interrupt";
    const url = isInterrupt ? (d?.interruptTtsUrl ?? s.question.ttsUrl) : s.question.ttsUrl;
    await sayLine(s.question.text, url);
    // only move on if nothing else changed meanwhile (e.g. user tapped the mic)
    setPhase((p) => (p === "asking" ? "ready" : p));
  }, []);

  const finish = useCallback(async () => {
    setPhase("finishing");
    try {
      await api(`/api/sessions/${id}/report`, { method: "POST" });
    } catch {
      /* the report page retries */
    }
    router.push(`/practise/${id}/report`);
  }, [id, router]);

  const advance = useCallback(
    async (fresh?: SessionDetail) => {
      const d = fresh ?? (await load());
      const s = nextStep(d);
      if (!s) return finish();
      await ask(s, d);
    },
    [ask, finish, load],
  );

  // Initial load + resend anything left in the outbox from a previous visit.
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        await resumeAnswers(id, () => undefined);
        const d = await load();
        if (!alive) return;
        const s = nextStep(d);
        if (!s) return router.replace(`/practise/${id}/report`);
        setStep(s);
        setPhase("intro");
      } catch (e) {
        setError({ message: e instanceof ApiError ? e.message : "Couldn't load the interview." });
        setPhase("error");
      }
    })();
    return () => {
      alive = false;
      stopPlayback();
    };
  }, [id, load, router]);

  const submit = useCallback(
    async (rec: Recording, s: Step, opts: { interrupted?: boolean } = {}) => {
      const isInterrupt = s.question.kind === "interrupt";
      const meta = {
        sessionId: id,
        clientId: rec.id, // stable per recording, so retries are idempotent
        durationMs: rec.durationMs,
        interrupted: Boolean(opts.interrupted),
        retake: false,
        ...(isInterrupt ? { kind: "interrupt" as const, parentQuestionId: s.main.id } : { questionId: s.question.id }),
      };
      return sendAnswer<AnswerResult>(rec.blob, rec.mime, meta);
    },
    [id],
  );

  const handleResult = useCallback(
    async (res: AnswerResult, s: Step) => {
      if (res.next.type === "followup") {
        await ask({ question: res.next.question, main: s.main, index: s.index }, detail);
      } else {
        await advance();
      }
    },
    [advance, ask, detail],
  );

  const sendAndContinue = useCallback(
    async (rec: Recording, s: Step) => {
      setPhase("thinking");
      setThinkingText(s.question.kind === "main" ? "Interviewer is noting that down…" : "Got it…");
      setError(null);
      try {
        const res = await submit(rec, s);
        if (s.question.kind === "interrupt" && cutOffUpload.current) {
          setThinkingText("Saving your earlier answer…");
          await cutOffUpload.current.catch(() => undefined);
          cutOffUpload.current = null;
        }
        await handleResult(res, s);
      } catch (e) {
        const err = e instanceof ApiError ? e : null;
        setError({ message: err?.message ?? "That answer didn't go through.", retryWith: err?.retryable ? { rec, step: s } : undefined });
        setPhase("ready");
      }
    },
    [handleResult, submit],
  );

  // Hard limit: polite interviewer interrupt (once per main question).
  const onLimit = useCallback(
    (rec: Recording) => {
      const s = stepRef.current;
      if (!s) return;
      if (s.question.kind === "main" && !interruptedRef.current.has(s.main.id)) {
        interruptedRef.current.add(s.main.id);
        // upload the cut-off answer in the background, interrupt right away
        cutOffUpload.current = submit(rec, s, { interrupted: true }).catch((e) =>
          setError({ message: e instanceof ApiError ? e.message : "Your previous answer didn't upload; it's saved on this device." }),
        );
        const child: QuestionDTO = {
          id: `pending-interrupt-${s.main.id}`,
          sessionId: id,
          position: s.main.position,
          kind: "interrupt",
          intent: s.main.intent,
          text: INTERRUPT_LINE,
          parentQuestionId: s.main.id,
          reason: "limit",
          ttsUrl: null,
        };
        void ask({ question: child, main: s.main, index: s.index }, detail);
      } else {
        void sendAndContinue(rec, s);
      }
    },
    [ask, detail, id, sendAndContinue, submit],
  );

  const rec = useRecorder({ limitMs, onLimit });

  async function onMic() {
    unlockAudio();
    if (!step) return;
    if (rec.state === "recording") {
      const r = await rec.stop();
      if (r) await sendAndContinue(r, step);
      return;
    }
    stopPlayback();
    setError(null);
    const ok = await rec.start();
    if (ok) setPhase("recording");
    else setPhase("ready");
  }

  const mains = useMemo(() => detail?.questions.filter((q) => q.kind === "main") ?? [], [detail]);
  const total = mains.length || 5;
  const recording = rec.state === "recording";

  if (phase === "loading") {
    return (
      <Shell back={{ href: "/", label: "Home" }}>
        <Thinking text="Loading your interview…" />
      </Shell>
    );
  }

  if (phase === "error" || !step || !detail) {
    return (
      <Shell back={{ href: "/", label: "Home" }}>
        <ErrorBox message={error?.message ?? "Something went wrong."} onRetry={() => window.location.reload()} />
      </Shell>
    );
  }

  if (phase === "intro") {
    const started = step.index > 0 || step.question.kind !== "main";
    return (
      <Shell back={{ href: "/", label: "Home" }} title={started ? "Pick up where you left off" : "Your interviewer is ready"}>
        <ul className="mb-6 space-y-2 text-lg">
          <li>• {total} questions{detail.session.config.role ? ` for ${detail.session.config.role}` : ""}. The interviewer may ask one follow-up.</li>
          <li>• Tap the mic to start each answer and tap again when you’re done. Pauses are fine. We measure them, but we won’t cut you off for thinking.</li>
          <li>• After {detail.session.config.answerLimitS} seconds the interviewer will politely stop you.</li>
          <li>• Find a quiet spot. Headphones help.</li>
        </ul>
        <PrimaryButton
          data-testid="start-interview"
          onClick={() => {
            unlockAudio();
            void ask(step, detail);
          }}
        >
          {started ? `Continue with question ${step.index + 1}` : "Start interview"}
        </PrimaryButton>
      </Shell>
    );
  }

  const label =
    step.question.kind === "followup" ? "Follow-up" : step.question.kind === "interrupt" ? "Interviewer" : `Question ${step.index + 1} of ${total}`;

  return (
    <Shell back={{ href: "/", label: "Home" }}>
      <div className="flex flex-1 flex-col">
        <div className="mb-2 flex items-center justify-between">
          <p className="text-sm font-bold uppercase tracking-wide text-muted" data-testid="question-label">
            {label}
          </p>
          <div className="flex gap-1.5" aria-hidden>
            {Array.from({ length: total }).map((_, i) => (
              <span key={i} className={`h-2.5 w-6 rounded-full ${i < step.index ? "bg-good" : i === step.index ? "bg-brand" : "bg-line"}`} />
            ))}
          </div>
        </div>
        <h1 className="text-[1.55rem] font-bold leading-snug" aria-live="polite" data-testid="question-text">
          {step.question.text}
        </h1>
        <div className="mt-2">
          <button
            type="button"
            className="min-h-10 text-base font-semibold text-brand underline disabled:opacity-40"
            disabled={recording || phase === "thinking"}
            onClick={() => {
              unlockAudio();
              void ask(step, detail);
            }}
          >
            Replay question
          </button>
        </div>

        <div className="mt-4 flex flex-col gap-3">
          {error && (
            <ErrorBox
              message={error.message}
              onRetry={error.retryWith ? () => void sendAndContinue(error.retryWith!.rec, error.retryWith!.step) : undefined}
            />
          )}
          {rec.micError && <MicHelp error={rec.micError} onRetry={onMic} />}
        </div>

        <div className="mt-auto flex flex-col items-center gap-4 pb-4 pt-8">
          {phase === "asking" && <Thinking text="Interviewer is speaking…" />}
          {phase === "thinking" && <Thinking text={thinkingText} />}
          {phase === "finishing" && <Thinking text="Wrapping up and building your report…" />}
          {recording && <RecordingIndicator elapsedMs={rec.elapsedMs} limitMs={limitMs} />}
          <MicButton
            recording={recording}
            busy={phase === "thinking" || phase === "finishing" || rec.state === "starting" || rec.state === "stopping"}
            onClick={onMic}
            label={recording ? "Tap when you’re done" : phase === "asking" ? "Tap to start answering" : "Tap to answer"}
          />
        </div>
        <div className="flex justify-center pt-2">
          <SecondaryButton
            className="border-none bg-transparent text-muted underline"
            disabled={recording || phase === "thinking" || phase === "finishing"}
            onClick={() => {
              if (confirm("End the interview now and see feedback on what you've answered so far?")) void finish();
            }}
          >
            End interview early
          </SecondaryButton>
        </div>
      </div>
    </Shell>
  );
}
