// Pattern memory: which feedback tags keep recurring across sessions, plus
// simple delivery trends. Only first attempts and debrief findings count;
// "Say it again" retakes and quick-practice sessions don't.

import { and, eq, inArray, or } from "drizzle-orm";
import { computePatterns, TAG_BY_ID, type Pattern } from "../analysis/tags";
import { db } from "../db/client";
import { attempts, feedbackItems, questions } from "../db/schema";
import type { Intent } from "../types";
import { purgeStaleInterviewerAudio } from "./debrief";
import { listSessions, type SessionListItem } from "./sessions";

export type Evidence = {
  sessionId: string;
  isDemo: boolean;
  createdAt: string;
  quote: string;
  startMs: number;
  speaker: string | null;
  kind: "mock" | "debrief";
  /** a question this can be practised on with Say it again (keeps the earlier answer as "before") */
  practiseQuestionId: string | null;
};
export type PatternWithEvidence = Pattern & { evidence: Evidence[]; practiseIntent: Intent | null; fix: string | null };
export type TrendPoint = { sessionId: string; createdAt: string; isDemo: boolean; fillersPerMin: number | null; longestPauseS: number | null; answers: number };
export type Progress = {
  patterns: PatternWithEvidence[];
  windowSize: number;
  trend: TrendPoint[];
  sessions: SessionListItem[];
};

export const PATTERN_WINDOW = 5;

export async function getProgress(): Promise<Progress> {
  await purgeStaleInterviewerAudio().catch((e) => console.error("[rewind] purge failed", e));
  const all = await listSessions(60);
  const eligible = all.filter((s) => s.status !== "practice" && s.answered > 0);
  const ids = eligible.map((s) => s.id);
  if (!ids.length) return { patterns: [], windowSize: 0, trend: [], sessions: all };

  const items = await db
    .select({
      sessionId: feedbackItems.sessionId,
      tag: feedbackItems.tag,
      kind: feedbackItems.kind,
      quote: feedbackItems.quote,
      startMs: feedbackItems.startMs,
      speaker: feedbackItems.speaker,
      fix: feedbackItems.fix,
      source: feedbackItems.source,
      questionId: questions.id,
      parentQuestionId: questions.parentQuestionId,
      questionKind: questions.kind,
      questionPosition: questions.position,
    })
    .from(feedbackItems)
    .innerJoin(attempts, eq(attempts.id, feedbackItems.attemptId))
    .innerJoin(questions, eq(questions.id, attempts.questionId))
    .where(and(inArray(feedbackItems.sessionId, ids), or(eq(attempts.attemptNo, 1), eq(feedbackItems.source, "debrief"))));

  const rows = eligible.map((s) => ({
    sessionId: s.id,
    createdAt: s.createdAt,
    isDemo: s.isDemo,
    tags: items.filter((i) => i.sessionId === s.id && i.kind === "issue").map((i) => i.tag),
  }));
  const byId = new Map(eligible.map((s) => [s.id, s]));
  const patterns: PatternWithEvidence[] = computePatterns(rows, PATTERN_WINDOW, 2).map((p) => {
    const evidence: Evidence[] = [];
    for (const sid of p.sessionIds) {
      const it = items.find((i) => i.sessionId === sid && i.tag === p.tag && i.kind === "issue");
      const s = byId.get(sid)!;
      if (!it) continue;
      // follow-ups practise their main question; the debrief narration/recording itself (position 0) isn't a question
      const practiseQuestionId =
        it.questionKind === "main" ? it.questionId : it.parentQuestionId ? it.parentQuestionId : it.questionKind === "debrief" && it.questionPosition > 0 ? it.questionId : null;
      evidence.push({ sessionId: sid, isDemo: s.isDemo, createdAt: s.createdAt, quote: it.quote, startMs: it.startMs, speaker: it.speaker, kind: s.kind, practiseQuestionId });
    }
    const latestFix = items.find((i) => i.sessionId === p.sessionIds[0] && i.tag === p.tag)?.fix ?? null;
    return { ...p, evidence, practiseIntent: (TAG_BY_ID[p.tag]?.practiseIntent as Intent | undefined) ?? null, fix: latestFix };
  });

  // Delivery trend: per session, over first-attempt candidate answers.
  const metricRows = await db
    .select({ sessionId: attempts.sessionId, metrics: attempts.metrics, track: attempts.track })
    .from(attempts)
    .where(and(inArray(attempts.sessionId, ids), eq(attempts.attemptNo, 1)));
  // Narrated debriefs are a retelling, not the interview itself, so they don't count towards delivery trends.
  const trend: TrendPoint[] = eligible
    .filter((s) => s.debriefMode !== "speak")
    .slice(0, 10)
    .reverse()
    .map((s) => {
      const ms = metricRows.filter((r) => r.sessionId === s.id && r.metrics && r.track !== "interviewer").map((r) => r.metrics!);
      const minutes = ms.reduce((t, m) => t + m.speakingMs / 60000, 0);
      const fillers = ms.reduce((t, m) => t + m.fillers.count, 0);
      const longest = ms.reduce((t, m) => Math.max(t, m.pauses.longestMs), 0);
      return {
        sessionId: s.id,
        createdAt: s.createdAt,
        isDemo: s.isDemo,
        fillersPerMin: minutes > 0.2 ? Math.round((fillers / minutes) * 10) / 10 : null,
        longestPauseS: ms.length ? Math.round(longest / 100) / 10 : null,
        answers: ms.length,
      };
    });

  return { patterns, windowSize: Math.min(PATTERN_WINDOW, eligible.length), trend, sessions: all };
}
