// Builds the feedback report for a question thread: delivery items computed in
// code plus content items from the LLM, all with aligned quotes/timestamps.

import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "../db/client";
import { deliveryItems } from "../analysis/deliveryItems";
import { violatesFeedbackPolicy } from "../analysis/guards";
import { analyzeContent, type ThreadPart } from "../prompts/feedback";
import type { FeedbackItemInput, Intent } from "../types";
import type { AttemptRow, QuestionRow } from "../db/schema";

const { sessions, questions, attempts, feedbackItems } = schema;

async function replaceItems(sessionId: string, attemptIds: string[], items: (FeedbackItemInput & { attemptId: string })[]) {
  await db.transaction(async (tx) => {
    if (attemptIds.length) await tx.delete(feedbackItems).where(inArray(feedbackItems.attemptId, attemptIds));
    if (items.length) {
      await tx.insert(feedbackItems).values(
        items.map((it) => ({
          attemptId: it.attemptId,
          sessionId,
          source: it.source,
          kind: it.kind,
          dimension: it.dimension,
          tag: it.tag,
          severity: it.severity,
          quote: it.quote,
          startMs: it.startMs,
          endMs: it.endMs,
          speaker: it.speaker ?? "candidate",
          why: it.why,
          fix: it.fix,
        })),
      );
    }
  });
}

function deliveryFor(a: AttemptRow, intent: Intent | null, answerLimitS: number) {
  if (!a.words || !a.metrics) return [];
  return deliveryItems(a.words, a.metrics, { intent, answerLimitS, interrupted: a.interrupted }).filter(
    (i) => !violatesFeedbackPolicy(i.why, i.fix),
  ).map((i) => ({ ...i, attemptId: a.id }));
}

/**
 * Claims an attempt for analysis so concurrent triggers (after() from the
 * answer upload and the report page) don't both run it. Stale claims (>3 min)
 * can be re-claimed.
 */
async function claim(attemptId: string, force: boolean): Promise<boolean> {
  if (force) {
    await db.update(attempts).set({ status: "analyzing" }).where(eq(attempts.id, attemptId));
    return true;
  }
  const rows = await db.execute<{ id: string }>(sql`
    update attempts set status = 'analyzing', analysis = coalesce(analysis, '{}'::jsonb) || jsonb_build_object('claimedAt', now())
    where id = ${attemptId}
      and (status = 'transcribed' or (status = 'analyzing' and coalesce((analysis->>'claimedAt')::timestamptz, now() - interval '1 hour') < now() - interval '3 minutes'))
    returning id`);
  return rows.length > 0;
}

/** Analyse the first-attempt thread of a main question (main + follow-up/interrupt). */
export async function analyzeThread(mainQuestionId: string, force = false): Promise<void> {
  const main = await db.query.questions.findFirst({ where: eq(questions.id, mainQuestionId) });
  if (!main) return;
  const session = await db.query.sessions.findFirst({ where: eq(sessions.id, main.sessionId) });
  if (!session) return;
  const child = await db.query.questions.findFirst({ where: eq(questions.parentQuestionId, main.id) });
  const mainAttempt = await db.query.attempts.findFirst({
    where: and(eq(attempts.questionId, main.id), eq(attempts.attemptNo, 1)),
  });
  if (!mainAttempt?.words) return;
  if (!(await claim(mainAttempt.id, force))) return;
  const childAttempt = child
    ? await db.query.attempts.findFirst({ where: and(eq(attempts.questionId, child.id), eq(attempts.attemptNo, 1)) })
    : undefined;

  const cfg = session.config;
  const intent = (main.intent as Intent | null) ?? null;
  const parts: ThreadPart[] = [{ attemptId: mainAttempt.id, label: "main", question: main.text, words: mainAttempt.words, metrics: mainAttempt.metrics! }];
  if (child && childAttempt?.words) {
    parts.push({ attemptId: childAttempt.id, label: child.kind === "interrupt" ? "interrupt" : "followup", question: child.text, words: childAttempt.words, metrics: childAttempt.metrics! });
  }

  const items: (FeedbackItemInput & { attemptId: string })[] = [
    ...deliveryFor(mainAttempt, intent, cfg.answerLimitS),
    ...(childAttempt ? deliveryFor(childAttempt, null, cfg.answerLimitS) : []),
  ];

  let analysis: Record<string, unknown> = { contentStatus: "ok" };
  try {
    const content = await analyzeContent({ cfg, intent, parts });
    // Code-computed tags win over duplicate LLM tags for the same attempt.
    const deliveryTags = new Set(items.map((i) => `${i.attemptId}:${i.tag}`));
    items.push(...content.items.filter((i) => !deliveryTags.has(`${i.attemptId}:${i.tag}`)));
    analysis = { contentStatus: "ok", verdicts: content.verdicts, betterOutline: content.betterOutline, droppedQuotes: content.dropped };
  } catch (e) {
    console.error("[rewind] content analysis failed", e);
    analysis = { contentStatus: "failed" };
  }

  const ids = parts.map((p) => p.attemptId);
  await replaceItems(session.id, ids, items);
  await db
    .update(attempts)
    .set({ analysis: { ...(mainAttempt.analysis ?? {}), ...analysis }, status: "analyzed" })
    .where(eq(attempts.id, mainAttempt.id));
  if (childAttempt) await db.update(attempts).set({ status: "analyzed" }).where(eq(attempts.id, childAttempt.id));
}

/** Analyse a "Say it again" re-take (single attempt, compared to the previous one). */
export async function analyzeRetake(attemptId: string, force = false): Promise<void> {
  const a = await db.query.attempts.findFirst({ where: eq(attempts.id, attemptId) });
  if (!a?.words) return;
  if (!(await claim(a.id, force))) return;
  const q = await db.query.questions.findFirst({ where: eq(questions.id, a.questionId) });
  const session = q && (await db.query.sessions.findFirst({ where: eq(sessions.id, q.sessionId) }));
  if (!q || !session) return;
  const intent = (q.intent as Intent | null) ?? null;

  const prev = await db.query.attempts.findMany({
    where: eq(attempts.questionId, q.id),
    orderBy: [asc(attempts.attemptNo)],
  });
  const before = prev.filter((p) => p.attemptNo < a.attemptNo);
  const prevTags = before.length
    ? (await db.select({ tag: feedbackItems.tag }).from(feedbackItems).where(eq(feedbackItems.attemptId, before[before.length - 1].id))).map((r) => r.tag)
    : [];

  const items = deliveryFor(a, intent, session.config.answerLimitS);
  let analysis: Record<string, unknown> = { contentStatus: "ok" };
  try {
    const content = await analyzeContent({
      cfg: session.config,
      intent,
      parts: [{ attemptId: a.id, label: "main", question: q.text, words: a.words, metrics: a.metrics! }],
      previousTags: [...new Set(prevTags)].filter((t) => t !== "strength"),
    });
    const deliveryTags = new Set(items.map((i) => i.tag));
    items.push(...content.items.filter((i) => !deliveryTags.has(i.tag)));
    analysis = { contentStatus: "ok", verdicts: content.verdicts, betterOutline: content.betterOutline, droppedQuotes: content.dropped };
  } catch (e) {
    console.error("[rewind] retake content analysis failed", e);
    analysis = { contentStatus: "failed" };
  }
  await replaceItems(session.id, [a.id], items);
  await db
    .update(attempts)
    .set({ analysis: { ...(a.analysis ?? {}), ...analysis }, status: "analyzed" })
    .where(eq(attempts.id, a.id));
}

/** Main questions whose first-attempt thread is complete but not yet analysed. */
export async function pendingThreads(sessionId: string): Promise<QuestionRow[]> {
  const qs = await db.query.questions.findMany({ where: eq(questions.sessionId, sessionId) });
  const as = await db.query.attempts.findMany({ where: eq(attempts.sessionId, sessionId) });
  return qs.filter((q) => {
    if (q.kind !== "main") return false;
    const first = as.find((a) => a.questionId === q.id && a.attemptNo === 1);
    return first && first.words && (first.status === "transcribed" || first.status === "analyzing");
  });
}
