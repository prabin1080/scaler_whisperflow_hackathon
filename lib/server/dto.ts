// Shapes returned to the browser.
import type { AttemptRow, FeedbackRow, QuestionRow, SessionRow } from "../db/schema";
import type { DeliveryMetrics, SessionConfig, Word } from "../types";

export type QuestionDTO = {
  id: string;
  sessionId: string;
  position: number;
  kind: QuestionRow["kind"];
  intent: string | null;
  text: string;
  parentQuestionId: string | null;
  reason: string | null;
  ttsUrl: string | null;
};

export type AttemptDTO = {
  id: string;
  questionId: string;
  attemptNo: number;
  audioUrl: string | null;
  clipStartMs: number | null;
  clipEndMs: number | null;
  durationMs: number | null;
  track: AttemptRow["track"];
  words: Word[];
  transcript: string;
  metrics: DeliveryMetrics | null;
  fillersPreserved: boolean | null;
  sttProvider: string | null;
  interrupted: boolean;
  status: string;
  analysis: Record<string, unknown> | null;
  createdAt: string;
};

export type FeedbackDTO = Omit<FeedbackRow, "createdAt"> & { createdAt: string };

export type SessionDTO = {
  id: string;
  kind: SessionRow["kind"];
  status: string;
  config: SessionConfig;
  result: Record<string, unknown> | null;
  isDemo: boolean;
  interviewerAudioDeletedAt: string | null;
  createdAt: string;
  completedAt: string | null;
};

export type SessionDetail = {
  session: SessionDTO;
  questions: QuestionDTO[];
  attempts: AttemptDTO[];
  feedback: FeedbackDTO[];
  interruptTtsUrl?: string | null;
};

export function sessionDTO(s: SessionRow): SessionDTO {
  return {
    id: s.id,
    kind: s.kind,
    status: s.status,
    config: s.config,
    result: s.result ?? null,
    isDemo: s.isDemo,
    interviewerAudioDeletedAt: s.interviewerAudioDeletedAt?.toISOString() ?? null,
    createdAt: s.createdAt.toISOString(),
    completedAt: s.completedAt?.toISOString() ?? null,
  };
}

export function questionDTO(q: QuestionRow, ttsUrl: string | null = null): QuestionDTO {
  return {
    id: q.id,
    sessionId: q.sessionId,
    position: q.position,
    kind: q.kind,
    intent: q.intent,
    text: q.text,
    parentQuestionId: q.parentQuestionId,
    reason: q.reason,
    ttsUrl,
  };
}

export function attemptDTO(a: AttemptRow, audioUrl: string | null): AttemptDTO {
  return {
    id: a.id,
    questionId: a.questionId,
    attemptNo: a.attemptNo,
    audioUrl,
    clipStartMs: a.clipStartMs,
    clipEndMs: a.clipEndMs,
    durationMs: a.durationMs,
    track: a.track,
    words: a.words ?? [],
    transcript: a.transcript ?? "",
    metrics: a.metrics ?? null,
    fillersPreserved: a.fillersPreserved,
    sttProvider: a.sttProvider,
    interrupted: a.interrupted,
    status: a.status,
    analysis: a.analysis ?? null,
    createdAt: a.createdAt.toISOString(),
  };
}

export function feedbackDTO(f: FeedbackRow): FeedbackDTO {
  return { ...f, createdAt: f.createdAt.toISOString() };
}
