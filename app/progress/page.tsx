"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "@/client/api";
import { DeleteSessionButton } from "@/components/sessions";
import { TrendTile } from "@/components/trend";
import { Card, DemoBadge, ErrorBox, Shell, Thinking } from "@/components/ui";
import { tagLabel } from "@/lib/analysis/deltas";
import type { Progress, PatternWithEvidence } from "@/lib/server/progress";
import type { SessionListItem } from "@/lib/server/sessions";
import { ROUND_LABEL, type Round } from "@/lib/types";

const shortDate = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short" });

export default function ProgressPage() {
  const [p, setP] = useState<Progress | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [version, setVersion] = useState(0);
  const load = useCallback(() => setVersion((v) => v + 1), []);
  useEffect(() => {
    let alive = true;
    api<Progress>("/api/progress")
      .then((out) => {
        if (!alive) return;
        setP(out);
        setError(null);
      })
      .catch((e) => alive && setError(e instanceof ApiError ? e.message : "Couldn't load your progress."));
    return () => {
      alive = false;
    };
  }, [version]);

  if (!p) {
    return <Shell back={{ href: "/", label: "Home" }}>{error ? <ErrorBox message={error} onRetry={load} /> : <Thinking text="Loading your progress…" />}</Shell>;
  }

  const hasDemo = p.sessions.some((s) => s.isDemo);
  const trendData = (key: "fillersPerMin" | "longestPauseS") => p.trend.map((t) => ({ label: shortDate(t.createdAt), value: t[key], demo: t.isDemo }));

  return (
    <Shell back={{ href: "/", label: "Home" }} title="Your patterns" wide>
      {hasDemo && (
        <p className="-mt-2 mb-4 rounded-xl bg-paper px-3 py-2 text-base text-muted">
          Sessions marked <DemoBadge /> are sample history so you can see how patterns work. Delete them any time.
        </p>
      )}

      {p.patterns.length > 0 ? (
        <div className="mb-6 flex flex-col gap-3" data-testid="patterns">
          {p.patterns.slice(0, 3).map((pt) => (
            <PatternCard key={pt.tag} pt={pt} />
          ))}
          {p.patterns.length > 3 && (
            <details className="rounded-2xl border border-line bg-card p-3">
              <summary className="min-h-10 cursor-pointer text-base font-semibold text-brand">
                {p.patterns.length - 3} more pattern{p.patterns.length - 3 > 1 ? "s" : ""}
              </summary>
              <div className="mt-3 flex flex-col gap-3">
                {p.patterns.slice(3).map((pt) => (
                  <PatternCard key={pt.tag} pt={pt} />
                ))}
              </div>
            </details>
          )}
        </div>
      ) : (
        <Card className="mb-6">
          <p className="text-lg">
            {p.windowSize < 2 ? "Do a couple of mock interviews or debriefs and the habits that keep showing up will appear here." : "No habit has shown up in more than one recent session. Nice work."}
          </p>
          <Link href="/practise/new" className="mt-3 flex min-h-12 items-center justify-center rounded-xl bg-brand text-base font-semibold text-white">
            Start a mock interview
          </Link>
        </Card>
      )}

      {p.trend.filter((t) => t.fillersPerMin !== null).length >= 2 && (
        <div className="mb-6 grid gap-3 sm:grid-cols-2">
          <TrendTile title="Fillers per minute" unit="/min" data={trendData("fillersPerMin")} fmt={(v) => v.toFixed(1)} />
          <TrendTile
            title="Longest pause"
            unit="s"
            data={trendData("longestPauseS")}
            fmt={(v) => v.toFixed(1)}
            note="Thinking pauses are fine. Long silences mid-answer are what interviewers notice."
          />
        </div>
      )}

      <h2 className="mb-2 text-xl font-bold">Sessions</h2>
      <ul className="flex flex-col gap-2" data-testid="session-list">
        {p.sessions.map((s) => (
          <SessionRow key={s.id} s={s} onDeleted={load} />
        ))}
        {p.sessions.length === 0 && <li className="text-base text-muted">No sessions yet.</li>}
      </ul>
    </Shell>
  );
}

function PatternCard({ pt }: { pt: PatternWithEvidence }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const target = pt.evidence.find((e) => e.practiseQuestionId);

  async function practise() {
    setErr(null);
    if (target?.practiseQuestionId) {
      router.push(`/practise/${target.sessionId}/q/${target.practiseQuestionId}/again`);
      return;
    }
    setBusy(true);
    try {
      const q = await api<{ sessionId: string; questionId: string }>("/api/questions", { method: "POST", json: { intent: pt.practiseIntent ?? "role_specific" } });
      router.push(`/practise/${q.sessionId}/q/${q.questionId}/again`);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Couldn't start practice.");
      setBusy(false);
    }
  }

  return (
    <Card data-testid="pattern" data-tag={pt.tag}>
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex h-12 min-w-12 shrink-0 flex-col items-center justify-center rounded-xl bg-warn-soft px-1 text-warn" aria-hidden>
          <span className="text-lg leading-none font-bold">
            {pt.sessionsWithTag}/{pt.sessionsConsidered}
          </span>
        </span>
        <p className="text-lg leading-snug font-semibold">{pt.sentence}</p>
      </div>
      <details className="mt-3">
        <summary className="min-h-10 cursor-pointer text-base font-semibold text-brand">See what you said ({pt.evidence.length})</summary>
        <ul className="mt-2 flex flex-col gap-2">
          {pt.evidence.map((e) => (
            <li key={e.sessionId} className="rounded-xl border-l-4 border-line bg-paper px-3 py-2">
              <span className="block text-base italic">“{e.quote}”</span>
              <span className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted">
                {shortDate(e.createdAt)} · {e.kind === "debrief" ? (e.speaker === "narration" ? "debrief, your retelling" : "real interview") : "mock interview"}
                {e.isDemo && <DemoBadge />}
                <Link href={e.kind === "debrief" ? `/debrief/${e.sessionId}` : `/practise/${e.sessionId}/report`} className="font-semibold text-brand underline">
                  Open
                </Link>
              </span>
            </li>
          ))}
        </ul>
      </details>
      {pt.fix && (
        <p className="mt-2 text-base">
          <span className="font-semibold">Try this: </span>
          {pt.fix}
        </p>
      )}
      <button
        type="button"
        onClick={practise}
        disabled={busy}
        className="mt-3 flex min-h-12 w-full items-center justify-center rounded-xl bg-brand text-base font-semibold text-white disabled:opacity-50"
        data-testid="practise-pattern"
      >
        {busy ? "Setting up…" : "Practise this now"}
      </button>
      {err && (
        <p role="alert" className="mt-2 text-sm text-bad">
          {err}
        </p>
      )}
    </Card>
  );
}

function SessionRow({ s, onDeleted }: { s: SessionListItem; onDeleted: () => void }) {
  const title =
    s.status === "practice"
      ? "Quick practice"
      : s.kind === "debrief"
        ? `Debrief${s.debriefMode === "live" ? " · recorded call" : s.debriefMode === "upload" ? " · uploaded" : " · talked through"}`
        : `Mock interview · ${ROUND_LABEL[s.round as Round] ?? s.round}`;
  const href =
    s.kind === "debrief"
      ? `/debrief/${s.id}`
      : s.status === "practice"
        ? s.firstQuestionId
          ? `/practise/${s.id}/q/${s.firstQuestionId}/again`
          : `/practise/${s.id}/report`
        : s.status === "complete"
          ? `/practise/${s.id}/report`
          : `/practise/${s.id}`;
  const unfinished = s.kind === "mock" && (s.status === "ready" || s.status === "in_progress");
  return (
    <li className="flex items-center gap-2 rounded-xl border border-line bg-card p-3" data-testid="session-row">
      <Link href={href} className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-2">
          <span className="text-base font-bold">{title}</span>
          {s.isDemo && <DemoBadge />}
          {unfinished && <span className="rounded-full bg-brand-soft px-2 py-0.5 text-xs font-bold text-brand">Continue</span>}
        </span>
        <span className="block truncate text-sm text-muted">
          {shortDate(s.createdAt)}
          {[s.role, s.company].filter(Boolean).length ? ` · ${[s.role, s.company].filter(Boolean).join(" · ")}` : ""}
        </span>
        {s.tags.length > 0 && (
          <span className="mt-1 flex flex-wrap gap-1">
            {s.tags.slice(0, 3).map((t) => (
              <span key={t} className="rounded-full bg-paper px-2 py-0.5 text-xs font-semibold text-muted">
                {tagLabel(t)}
              </span>
            ))}
            {s.tags.length > 3 && <span className="text-xs text-muted">+{s.tags.length - 3}</span>}
          </span>
        )}
      </Link>
      {!s.isDemo && <DeleteSessionButton sessionId={s.id} compact onDeleted={onDeleted} />}
    </li>
  );
}
