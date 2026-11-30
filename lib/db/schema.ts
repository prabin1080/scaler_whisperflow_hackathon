import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { DeliveryMetrics, SessionConfig, Word } from "../types";

export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id").notNull().default("demo"),
    kind: text("kind").$type<"mock" | "debrief">().notNull(),
    status: text("status").notNull().default("setup"),
    config: jsonb("config").$type<SessionConfig>().notNull(),
    result: jsonb("result").$type<Record<string, unknown>>(),
    isDemo: boolean("is_demo").notNull().default(false),
    interviewerAudioDeletedAt: timestamp("interviewer_audio_deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [index("sessions_user_created_idx").on(t.userId, t.createdAt)],
);

export const questions = pgTable(
  "questions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    parentQuestionId: uuid("parent_question_id"),
    kind: text("kind").$type<"main" | "followup" | "interrupt" | "debrief">().notNull(),
    intent: text("intent"),
    text: text("text").notNull(),
    ttsPath: text("tts_path"),
    /** why a follow-up was asked (vague, no_numbers, we_not_i, dodged, limit) */
    reason: text("reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("questions_session_idx").on(t.sessionId, t.position),
    // one follow-up / interrupt per parent question
    uniqueIndex("questions_one_child_per_parent").on(t.parentQuestionId).where(sql`${t.parentQuestionId} is not null`),
  ],
);

export const attempts = pgTable(
  "attempts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    questionId: uuid("question_id")
      .notNull()
      .references(() => questions.id, { onDelete: "cascade" }),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    attemptNo: integer("attempt_no").notNull().default(1),
    clientId: text("client_id"),
    audioPath: text("audio_path"),
    mime: text("mime"),
    durationMs: integer("duration_ms"),
    clipStartMs: integer("clip_start_ms"),
    clipEndMs: integer("clip_end_ms"),
    track: text("track").$type<"candidate" | "interviewer" | "mixed">().notNull().default("candidate"),
    words: jsonb("words").$type<Word[]>(),
    transcript: text("transcript"),
    metrics: jsonb("metrics").$type<DeliveryMetrics>(),
    sttProvider: text("stt_provider"),
    fillersPreserved: boolean("fillers_preserved"),
    interrupted: boolean("interrupted").notNull().default(false),
    status: text("status").notNull().default("uploaded"), // uploaded | transcribed | analyzed | failed
    analysis: jsonb("analysis").$type<Record<string, unknown>>(),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("attempts_client_id_uq").on(t.clientId),
    index("attempts_question_idx").on(t.questionId, t.attemptNo),
  ],
);

export const feedbackItems = pgTable(
  "feedback_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    attemptId: uuid("attempt_id").references(() => attempts.id, { onDelete: "cascade" }),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    source: text("source").$type<"delivery" | "content" | "debrief">().notNull(),
    kind: text("kind").$type<"issue" | "strength">().notNull().default("issue"),
    dimension: text("dimension").notNull(),
    tag: text("tag").notNull(),
    severity: text("severity").notNull().default("medium"),
    quote: text("quote").notNull(),
    startMs: integer("start_ms").notNull(),
    endMs: integer("end_ms").notNull(),
    speaker: text("speaker"),
    why: text("why").notNull(),
    fix: text("fix").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("feedback_tag_session_idx").on(t.tag, t.sessionId), index("feedback_attempt_idx").on(t.attemptId)],
);

export type SessionRow = typeof sessions.$inferSelect;
export type QuestionRow = typeof questions.$inferSelect;
export type AttemptRow = typeof attempts.$inferSelect;
export type FeedbackRow = typeof feedbackItems.$inferSelect;
