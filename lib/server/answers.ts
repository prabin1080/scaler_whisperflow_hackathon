// One recorded answer: store → transcribe → metrics → decide the next turn.

import { and, desc, eq } from "drizzle-orm";
import { sttAdapter } from "../adapters/stt";
import { INTERRUPT_LINE } from "../config";
import { db, schema } from "../db/client";
import type { QuestionRow } from "../db/schema";
import { AppError } from "../errors";
import { computeMetrics, spokenWords } from "../analysis/metrics";
import { decideProbe } from "../prompts/turn";
import { extFor, storage } from "../storage";
import type { DeliveryMetrics, Intent } from "../types";
import { analyzeRetake, analyzeThread } from "./analysis";
import { questionDTO, type QuestionDTO } from "./dto";
import { ensureQuestionTts } from "./sessions";
import { ttsUrl } from "./tts";

const { sessions, questions, attempts } = schema;

export type AnswerMeta = {
  sessionId: string;
  questionId?: string;
  /** for an interrupt answer: the main question that was cut short */
  parentQuestionId?: string;
  kind?: "interrupt";
  clientId: string;
  durationMs: number;
  interrupted: boolean;
  retake: boolean;
};

export type NextStep =
  | { type: "followup"; question: QuestionDTO }
  | { type: "interrupt"; question: QuestionDTO }
  | { type: "next" }
  | { type: "done" };

export type AnswerResult = {
  attemptId: string;
  questionId: string;
  attemptNo: number;
  transcript: string;
  metrics: DeliveryMetrics;
  fillersPreserved: boolean;
  next: NextStep;
};

async function findOrCreateChild(parent: QuestionRow, kind: "interrupt" | "followup", text: string, reason: string): Promise<QuestionRow> {
  const existing = await db.query.questions.findFirst({ where: eq(questions.parentQuestionId, parent.id) });
  if (existing) return existing;
  try {
    const [row] = await db
      .insert(questions)
      .values({ sessionId: parent.sessionId, position: parent.position, parentQuestionId: parent.id, kind, intent: parent.intent, text, reason })
      .returning();
    return row;
  } catch {
    // unique index race: another request created it first
    const row = await db.query.questions.findFirst({ where: eq(questions.parentQuestionId, parent.id) });
    if (!row) throw new AppError("INTERNAL", { detail: "child question race" });
    return row;
  }
}

export async function processAnswer(
  meta: AnswerMeta,
  bytes: Uint8Array,
  mime: string,
): Promise<{ result: AnswerResult; background: (() => Promise<void>) | null }> {
  // Idempotent retries from the client outbox.
  const dup = await db.query.attempts.findFirst({ where: eq(attempts.clientId, meta.clientId) });
  if (dup && dup.status !== "failed" && dup.metrics) {
    const turn = (dup.analysis?.turn as NextStep | undefined) ?? { type: "next" };
    return {
      result: {
        attemptId: dup.id,
        questionId: dup.questionId,
        attemptNo: dup.attemptNo,
        transcript: dup.transcript ?? "",
        metrics: dup.metrics,
        fillersPreserved: dup.fillersPreserved ?? true,
        next: turn,
      },
      background: null,
    };
  }
  if (dup) await db.delete(attempts).where(eq(attempts.id, dup.id));

  const session = await db.query.sessions.findFirst({ where: eq(sessions.id, meta.sessionId) });
  if (!session) throw new AppError("NOT_FOUND");

  // Resolve the question being answered.
  let question: QuestionRow | undefined;
  if (meta.kind === "interrupt") {
    const parent = await db.query.questions.findFirst({ where: and(eq(questions.id, meta.parentQuestionId ?? ""), eq(questions.sessionId, session.id)) });
    if (!parent) throw new AppError("NOT_FOUND", { detail: "interrupt parent" });
    question = await findOrCreateChild(parent, "interrupt", INTERRUPT_LINE, "limit");
  } else {
    question = await db.query.questions.findFirst({ where: and(eq(questions.id, meta.questionId ?? ""), eq(questions.sessionId, session.id)) });
  }
  if (!question) throw new AppError("NOT_FOUND", { detail: "question" });

  // Attempt number: re-takes append; a first answer replaces a failed earlier try.
  const prior = await db.query.attempts.findMany({ where: eq(attempts.questionId, question.id), orderBy: [desc(attempts.attemptNo)] });
  let attemptNo = 1;
  if (meta.retake || question.kind === "debrief") {
    attemptNo = (prior[0]?.attemptNo ?? 0) + 1;
  } else if (prior.length) {
    const first = prior.find((p) => p.attemptNo === 1);
    if (first && first.status !== "failed" && first.metrics) {
      // already answered (e.g. a duplicate from another tab) — treat as a re-take
      attemptNo = (prior[0]?.attemptNo ?? 0) + 1;
    } else if (first) {
      await db.delete(attempts).where(eq(attempts.id, first.id));
    }
  }

  const [row] = await db
    .insert(attempts)
    .values({
      questionId: question.id,
      sessionId: session.id,
      attemptNo,
      clientId: meta.clientId,
      mime,
      durationMs: Math.round(meta.durationMs),
      interrupted: meta.interrupted,
      status: "uploaded",
      track: "candidate",
    })
    .returning();
  const audioPath = `sessions/${session.id}/answers/${row.id}.${extFor(mime)}`;

  const intent = (question.intent as Intent | null) ?? null;
  const hint =
    meta.retake ? "retake" : question.kind === "followup" ? "followup" : question.kind === "interrupt" ? "interrupt" : intent ?? "default";

  const [, stt] = await Promise.all([
    storage().put(audioPath, bytes, mime),
    sttAdapter()
      .transcribe({ bytes, mimeType: mime, hint })
      .catch(async (e) => {
        await db.update(attempts).set({ status: "failed", error: String(e?.detail ?? e), audioPath }).where(eq(attempts.id, row.id));
        throw e;
      }),
  ]);

  if (spokenWords(stt.words).length === 0) {
    await db.update(attempts).set({ status: "failed", error: "no speech", audioPath }).where(eq(attempts.id, row.id));
    throw new AppError("STT_NO_SPEECH", { status: 422 });
  }

  const metrics = computeMetrics(stt.words, {
    pauseThresholdMs: session.config.pauseThresholdS * 1000,
    durationMs: Math.max(meta.durationMs, stt.words[stt.words.length - 1]?.endMs ?? 0),
    fillersPreserved: stt.fillersPreserved,
  });

  // Decide what happens next.
  let next: NextStep = { type: "next" };
  let background: (() => Promise<void>) | null = null;
  const isMock = session.kind === "mock";
  if (meta.retake || question.kind === "debrief") {
    next = { type: "done" };
    background = () => analyzeRetake(row.id);
  } else if (isMock && question.kind === "main") {
    if (meta.interrupted) {
      const child = await findOrCreateChild(question, "interrupt", INTERRUPT_LINE, "limit");
      next = { type: "interrupt", question: questionDTO(child, await ttsUrl(INTERRUPT_LINE)) };
      // The one-line outcome may have been uploaded before this (parallel uploads).
      const childAnswered = await db.query.attempts.findFirst({ where: eq(attempts.questionId, child.id) });
      if (childAnswered) {
        const qid = question.id;
        background = () => analyzeThread(qid);
      }
    } else {
      const decision = await decideProbe({ question: question.text, intent, transcript: stt.text, metrics });
      const existingChild = await db.query.questions.findFirst({ where: eq(questions.parentQuestionId, question.id) });
      if (decision.probe && !existingChild) {
        const child = await findOrCreateChild(question, "followup", decision.probe, decision.reason);
        const ttsPath = await ensureQuestionTts(child);
        const url = ttsPath ? await storage().signedDownloadUrl(ttsPath, 6 * 3600).catch(() => null) : null;
        next = { type: "followup", question: questionDTO(child, url) };
      } else {
        const qid = question.id;
        background = () => analyzeThread(qid);
      }
    }
  } else if (isMock && question.parentQuestionId) {
    const parentId = question.parentQuestionId;
    background = () => analyzeThread(parentId);
  }

  await db
    .update(attempts)
    .set({
      audioPath,
      words: stt.words,
      transcript: stt.text,
      metrics,
      sttProvider: stt.provider,
      fillersPreserved: stt.fillersPreserved,
      status: "transcribed",
      analysis: { turn: next },
    })
    .where(eq(attempts.id, row.id));

  if (isMock && session.status === "ready") {
    await db.update(sessions).set({ status: "in_progress" }).where(eq(sessions.id, session.id));
  }

  return {
    result: {
      attemptId: row.id,
      questionId: question.id,
      attemptNo,
      transcript: stt.text,
      metrics,
      fillersPreserved: stt.fillersPreserved,
      next,
    },
    background,
  };
}
