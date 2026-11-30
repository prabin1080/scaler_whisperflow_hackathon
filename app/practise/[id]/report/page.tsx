"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError } from "@/client/api";
import { stopPlayback } from "@/client/player";
import { AnswerPlayer, FeedbackCard, FillersNotice, MetricsRow, QuoteButton, TranscriptView } from "@/components/feedback";
import { DeleteSessionButton } from "@/components/sessions";
import { Card, DemoBadge, ErrorBox, Shell, Thinking } from "@/components/ui";
import { TAG_BY_ID } from "@/lib/analysis/tags";
import type { AttemptDTO, FeedbackDTO, QuestionDTO, SessionDetail } from "@/lib/server/dto";
import { ROUND_LABEL } from "@/lib/types";

const SEV = { high: 0, medium: 1, low: 2 } as Record<string, number>;

type Thread = { main: QuestionDTO; parts: { q: QuestionDTO; a: AttemptDTO }[]; items: FeedbackDTO[]; analysed: boolean; mainAttempt?: AttemptDTO };

function threads(d: SessionDetail): Thread[] {
  const mains = d.questions.filter((q) => q.kind === "main").sort((a, b) => a.position - b.position);
  return mains
    .map((main) => {
      const qs = [main, ...d.questions.filter((q) => q.parentQuestionId === main.id)];
      const parts = qs
        .map((q) => ({ q, a: d.attempts.find((a) => a.questionId === q.id && a.attemptNo === 1 && a.status !== "failed") }))
        .filter((p): p is { q: QuestionDTO; a: AttemptDTO } => Boolean(p.a));
      const ids = new Set(parts.map((p) => p.a.id));
      return {
        main,
        parts,
        items: d.feedback.filter((f) => f.attemptId && ids.has(f.attemptId)),
        analysed: parts.length > 0 && parts[0].a.status === "analyzed",
        mainAttempt: parts[0]?.a,
      };
    })
    .filter((t) => t.parts.length > 0);
}

export default function ReportPage() {
  const { id } = useParams<{ id: string }>();
  const [d, setD] = useState<SessionDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const kicked = useRef(0);

  const load = useCallback(async () => {
    try {
      const out = await api<SessionDetail>(`/api/sessions/${id}`);
      setD(out);
      setError(null);
      return out;
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't load the report.");
      return null;
    }
  }, [id]);

  // Poll until every answered question has been analysed; nudge the server if something is stuck.
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const started = Date.now();
    const tick = async () => {
      const out = await load();
      if (!alive || !out) return;
      const pending = threads(out).filter((t) => !t.analysed);
      if (pending.length > 0) {
        if (Date.now() - started > 12000 * (kicked.current + 1) && kicked.current < 3) {
          kicked.current++;
          api(`/api/sessions/${id}/report`, { method: "POST" }).catch(() => undefined);
        }
        timer = setTimeout(tick, 2500);
      }
    };
    void tick();
    return () => {
      alive = false;
      clearTimeout(timer);
      stopPlayback();
    };
  }, [id, load]);

  if (!d) {
    return (
      <Shell back={{ href: "/", label: "Home" }}>
        {error ? <ErrorBox message={error} onRetry={load} /> : <Thinking text="Loading your report…" />}
      </Shell>
    );
  }

  const ts = threads(d);
  const attemptsById = new Map(d.attempts.map((a) => [a.id, a]));
  const issues = d.feedback
    .filter((f) => f.kind === "issue" && ts.some((t) => t.items.includes(f)))
    .sort((a, b) => (SEV[a.severity] ?? 3) - (SEV[b.severity] ?? 3) || (a.source === "content" ? -1 : 1));
  const top: FeedbackDTO[] = [];
  for (const f of issues) if (!top.some((t) => t.tag === f.tag) && top.length < 3) top.push(f);
  const strengths = d.feedback.filter((f) => f.kind === "strength").slice(0, 2);
  const pending = ts.filter((t) => !t.analysed).length;
  const cfg = d.session.config;
  const fillersDropped = d.attempts.some((a) => a.fillersPreserved === false);

  return (
    <Shell back={{ href: "/", label: "Home" }} wide>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <h1 className="text-[1.6rem] font-bold leading-tight">Your feedback</h1>
        {d.session.isDemo && <DemoBadge />}
      </div>
      <p className="-mt-2 mb-4 text-base text-muted">
        {[cfg.role, cfg.company, ROUND_LABEL[cfg.round]].filter(Boolean).join(" · ")}
        {cfg.interviewDate ? ` · interview on ${new Date(cfg.interviewDate + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short" })}` : ""}
      </p>
      {pending > 0 && (
        <div className="mb-4">
          <Thinking text={`Analysing ${pending} answer${pending > 1 ? "s" : ""}… feedback appears as it’s ready.`} />
        </div>
      )}
      {fillersDropped && <div className="mb-4"><FillersNotice /></div>}

      {top.length > 0 && (
        <Card className="mb-4">
          <h2 className="mb-3 text-xl font-bold">Fix these first</h2>
          <ol className="flex flex-col gap-3">
            {top.map((f, i) => (
              <li key={f.id} className="flex flex-col gap-1">
                <span className="text-base font-bold">
                  {i + 1}. {TAG_BY_ID[f.tag]?.label ?? f.tag}
                </span>
                <QuoteButton item={f} attempt={f.attemptId ? attemptsById.get(f.attemptId) : null} />
                <span className="text-base">{f.fix}</span>
              </li>
            ))}
          </ol>
        </Card>
      )}

      {strengths.length > 0 && (
        <Card className="mb-4">
          <h2 className="mb-3 text-xl font-bold text-good">What worked</h2>
          <div className="flex flex-col gap-3">
            {strengths.map((f) => (
              <div key={f.id} className="flex flex-col gap-1">
                <QuoteButton item={f} attempt={f.attemptId ? attemptsById.get(f.attemptId) : null} />
                <span className="text-base">{f.why}</span>
              </div>
            ))}
          </div>
        </Card>
      )}

      <div className="flex flex-col gap-4">
        {ts.map((t, idx) => (
          <QuestionCard key={t.main.id} t={t} idx={idx} sessionId={id} onRetry={load} isDemo={d.session.isDemo} />
        ))}
      </div>

      <div className="mt-8 flex flex-col gap-3">
        <Link href="/practise/new" className="flex min-h-14 items-center justify-center rounded-xl bg-brand text-lg font-semibold text-white">
          Start another mock interview
        </Link>
        <Link href="/progress" className="flex min-h-12 items-center justify-center rounded-xl border border-line bg-card text-base font-semibold">
          See your patterns
        </Link>
        {!d.session.isDemo && <DeleteSessionButton sessionId={id} />}
      </div>
    </Shell>
  );
}

function QuestionCard({ t, idx, sessionId, onRetry, isDemo }: { t: Thread; idx: number; sessionId: string; onRetry: () => void; isDemo: boolean }) {
  const analysis = (t.mainAttempt?.analysis ?? {}) as { verdicts?: Record<string, string>; betterOutline?: string[]; contentStatus?: string };
  const [retrying, setRetrying] = useState(false);
  const verdictLabels: Record<string, string> = { relevance: "Relevance", structure: "Structure", specificity: "Specificity", impact: "Measurable impact", conciseness: "Conciseness" };
  return (
    <Card>
      <p className="text-sm font-bold uppercase tracking-wide text-muted">Question {idx + 1}</p>
      <h2 className="mb-3 text-xl font-bold leading-snug">{t.main.text}</h2>

      {t.parts.map(({ q, a }) => {
        const label = q.kind === "main" ? (a.interrupted ? "Your answer (stopped at the time limit)" : "Your answer") : q.kind === "interrupt" ? "One-line outcome" : "Follow-up";
        const items = t.items.filter((f) => f.attemptId === a.id);
        return (
          <div key={a.id} className="mb-4 flex flex-col gap-3 border-t border-line pt-3 first:border-t-0 first:pt-0">
            {q.kind !== "main" && <p className="text-base font-semibold text-brand">Interviewer: “{q.text}”</p>}
            <AnswerPlayer attempt={a} label={label} />
            {a.metrics && <MetricsRow m={a.metrics} />}
            <details className="rounded-xl bg-paper p-3" open={!isDemo}>
              <summary className="min-h-8 cursor-pointer text-base font-semibold">Transcript</summary>
              <div className="mt-2">
                <TranscriptView attempt={a} items={items} />
              </div>
            </details>
          </div>
        );
      })}

      {!t.analysed && <Thinking text="Analysing this answer…" />}
      {t.analysed && analysis.contentStatus === "failed" && (
        <ErrorBox
          message="Content feedback didn't finish for this answer. Delivery feedback below is still accurate."
          retryLabel={retrying ? "Retrying…" : "Retry content feedback"}
          onRetry={async () => {
            setRetrying(true);
            await api(`/api/attempts/${t.mainAttempt!.id}/analyze`, { method: "POST" }).catch(() => undefined);
            setRetrying(false);
            onRetry();
          }}
        />
      )}

      {t.analysed && analysis.verdicts && (
        <dl className="mb-3 grid gap-1 text-base">
          {Object.entries(analysis.verdicts).map(([k, v]) => (
            <div key={k}>
              <dt className="inline font-semibold">{verdictLabels[k] ?? k}: </dt>
              <dd className="inline">{v}</dd>
            </div>
          ))}
        </dl>
      )}

      {t.items.length > 0 && (
        <div className="flex flex-col gap-3">
          {t.items
            .slice()
            .sort((a, b) => (a.kind === "strength" ? 1 : 0) - (b.kind === "strength" ? 1 : 0) || (SEV[a.severity] ?? 3) - (SEV[b.severity] ?? 3))
            .map((f) => (
              <FeedbackCard key={f.id} item={f} attempt={t.parts.find((p) => p.a.id === f.attemptId)?.a} />
            ))}
        </div>
      )}
      {t.analysed && t.items.length === 0 && <p className="text-base text-muted">No issues found in this answer.</p>}

      {analysis.betterOutline && analysis.betterOutline.length > 0 && (
        <div className="mt-3 rounded-xl bg-good-soft p-3">
          <p className="text-base font-bold text-good">A stronger version could go:</p>
          <ol className="mt-1 list-decimal pl-5 text-base">
            {analysis.betterOutline.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ol>
        </div>
      )}

      <Link
        href={`/practise/${sessionId}/q/${t.main.id}/again`}
        data-testid="say-it-again"
        className="mt-4 flex min-h-14 items-center justify-center rounded-xl bg-brand text-lg font-semibold text-white"
      >
        Say it again
      </Link>
    </Card>
  );
}
