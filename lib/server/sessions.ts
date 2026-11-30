import { asc, desc, eq, inArray } from "drizzle-orm";
import { DEMO_USER_ID, INTERRUPT_LINE } from "../config";
import { db, schema } from "../db/client";
import type { QuestionRow } from "../db/schema";
import { AppError } from "../errors";
import { planQuestions } from "../prompts/questions";
import { storage } from "../storage";
import type { SessionConfig } from "../types";
import { attemptDTO, feedbackDTO, questionDTO, sessionDTO, type SessionDetail } from "./dto";
import { ensureTts, ttsUrl } from "./tts";

const { sessions, questions, attempts, feedbackItems } = schema;

/** Synthesises (once) and records the interviewer audio for a question. */
export async function ensureQuestionTts(q: QuestionRow): Promise<string | null> {
  if (q.ttsPath) return q.ttsPath;
  try {
    const p = await ensureTts(q.text, q.sessionId);
    await db.update(questions).set({ ttsPath: p }).where(eq(questions.id, q.id));
    return p;
  } catch (e) {
    console.error("[rewind] question tts failed", e);
    return null;
  }
}

export async function createMockSession(config: SessionConfig): Promise<string> {
  const [s] = await db.insert(sessions).values({ kind: "mock", status: "ready", config, userId: DEMO_USER_ID }).returning();
  const plan = await planQuestions(config);
  const rows = await db
    .insert(questions)
    .values(plan.map((q, i) => ({ sessionId: s.id, position: i + 1, kind: "main" as const, intent: q.intent, text: q.text })))
    .returning();
  // Pre-synthesise every question and the interrupt line in parallel so the
  // interviewer speaks instantly during the session.
  await Promise.all([...rows.map((q) => ensureQuestionTts(q)), ensureTts(INTERRUPT_LINE).catch(() => null)]);
  return s.id;
}

export async function getSessionDetail(id: string, opts: { tts?: boolean } = {}): Promise<SessionDetail> {
  const s = await db.query.sessions.findFirst({ where: eq(sessions.id, id) });
  if (!s) throw new AppError("NOT_FOUND");
  const qs = await db.query.questions.findMany({ where: eq(questions.sessionId, id), orderBy: [asc(questions.position), asc(questions.createdAt)] });
  const as = await db.query.attempts.findMany({ where: eq(attempts.sessionId, id), orderBy: [asc(attempts.createdAt)] });
  const fb = await db.query.feedbackItems.findMany({ where: eq(feedbackItems.sessionId, id), orderBy: [asc(feedbackItems.startMs)] });

  if (opts.tts) for (const q of qs) q.ttsPath = await ensureQuestionTts(q);
  const paths = [...as.map((a) => a.audioPath), ...(opts.tts ? qs.map((q) => q.ttsPath) : [])].filter((p): p is string => Boolean(p));
  const signed = await storage().signedDownloadUrls([...new Set(paths)], 6 * 3600).catch(() => ({}) as Record<string, string>);

  return {
    session: sessionDTO(s),
    questions: qs.map((q) => questionDTO(q, q.ttsPath ? (signed[q.ttsPath] ?? null) : null)),
    attempts: as.map((a) => attemptDTO(a, a.audioPath ? (signed[a.audioPath] ?? null) : null)),
    feedback: fb.map(feedbackDTO),
    ...(opts.tts ? { interruptTtsUrl: await ttsUrl(INTERRUPT_LINE) } : {}),
  };
}

export async function deleteSession(id: string): Promise<void> {
  const s = await db.query.sessions.findFirst({ where: eq(sessions.id, id) });
  if (!s) throw new AppError("NOT_FOUND");
  // The live link is shared by every judge on one demo account: keep the seeded examples.
  if (s.isDemo) throw new AppError("BAD_REQUEST", { message: "Demo data can't be deleted. Create your own debrief to try Delete." });
  await storage().removePrefix(`sessions/${id}`);
  await db.delete(sessions).where(eq(sessions.id, id));
}

export type SessionListItem = {
  id: string;
  kind: "mock" | "debrief";
  status: string;
  isDemo: boolean;
  createdAt: string;
  role: string;
  company: string;
  round: string;
  debriefMode: string | null;
  answered: number;
  tags: string[];
  /** quick-practice sessions open straight on their question */
  firstQuestionId: string | null;
};

export async function listSessions(limit = 50): Promise<SessionListItem[]> {
  const ss = await db.query.sessions.findMany({ where: eq(sessions.userId, DEMO_USER_ID), orderBy: [desc(sessions.createdAt)], limit });
  if (ss.length === 0) return [];
  const ids = ss.map((s) => s.id);
  const as = await db.select({ sessionId: attempts.sessionId, status: attempts.status }).from(attempts).where(inArray(attempts.sessionId, ids));
  const tags = await db.select({ sessionId: feedbackItems.sessionId, tag: feedbackItems.tag, kind: feedbackItems.kind }).from(feedbackItems).where(inArray(feedbackItems.sessionId, ids));
  const practiceIds = ss.filter((s) => s.status === "practice").map((s) => s.id);
  const firstQs = practiceIds.length
    ? await db.select({ sessionId: questions.sessionId, id: questions.id, position: questions.position }).from(questions).where(inArray(questions.sessionId, practiceIds))
    : [];
  return ss.map((s) => ({
    id: s.id,
    kind: s.kind,
    status: s.status,
    isDemo: s.isDemo,
    createdAt: s.createdAt.toISOString(),
    role: s.config.role,
    company: s.config.company,
    round: s.config.round,
    debriefMode: s.config.debriefMode ?? null,
    answered: as.filter((a) => a.sessionId === s.id && a.status !== "failed").length,
    tags: [...new Set(tags.filter((t) => t.sessionId === s.id && t.kind === "issue").map((t) => t.tag))],
    firstQuestionId: firstQs.filter((q) => q.sessionId === s.id).sort((a, b) => a.position - b.position)[0]?.id ?? null,
  }));
}
