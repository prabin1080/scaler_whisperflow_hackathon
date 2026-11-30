// Shared types used by both the browser and the server.

export type Word = {
  text: string;
  startMs: number;
  endMs: number;
  /** "word" = spoken token, "event" = non-speech tag such as (laughs). */
  type?: "word" | "event";
  speaker?: string;
};

export const ROUNDS = ["hr", "hiring_manager", "behavioural"] as const;
export type Round = (typeof ROUNDS)[number];
export const ROUND_LABEL: Record<Round, string> = {
  hr: "HR round",
  hiring_manager: "Hiring manager round",
  behavioural: "Behavioural round",
};

export const INTENTS = [
  "tmay",
  "why_leaving",
  "career_gap",
  "expected_ctc",
  "dreaded",
  "role_specific",
  "behavioural",
] as const;
export type Intent = (typeof INTENTS)[number];

export type QuestionKind = "main" | "followup" | "interrupt" | "debrief";
export type SessionKind = "mock" | "debrief";
export type DebriefMode = "speak" | "live" | "upload";

export type SessionConfig = {
  role: string;
  company: string;
  round: Round;
  interviewDate: string | null; // ISO yyyy-mm-dd
  background: string;
  hasGap: boolean;
  gapDetails: string;
  dreads: string[];
  answerLimitS: number;
  pauseThresholdS: number;
  debriefMode?: DebriefMode;
  consentAt?: string | null;
};

export const DEFAULT_CONFIG: SessionConfig = {
  role: "",
  company: "",
  round: "hiring_manager",
  interviewDate: null,
  background: "",
  hasGap: false,
  gapDetails: "",
  dreads: [],
  answerLimitS: 90,
  pauseThresholdS: 3,
};

export type Occurrence = {
  text: string;
  startMs: number;
  endMs: number;
  wordIndex: number;
  wordEnd: number; // inclusive
};

export type Pause = {
  startMs: number;
  endMs: number;
  durationMs: number;
  /** index of the word before the pause (-1 = before the first word) */
  afterWordIndex: number;
  position: "start" | "mid";
};

export type DeliveryMetrics = {
  durationMs: number;
  wordCount: number;
  speakingMs: number;
  wpm: number | null;
  fillers: {
    count: number;
    perMin: number;
    byWord: Record<string, number>;
    occurrences: Occurrence[];
    /** false when the STT provider strips um/uh, so those can't be counted */
    preserved: boolean;
  };
  pauses: {
    thresholdMs: number;
    count: number;
    longestMs: number;
    items: Pause[];
    timeToFirstWordMs: number | null;
  };
  hedges: { count: number; occurrences: Occurrence[] };
  apologies: { count: number; occurrences: Occurrence[] };
  pronouns: { i: number; we: number; iRatio: number | null; weOccurrences: Occurrence[] };
  minimisers: { count: number; occurrences: Occurrence[] };
  numbers: { count: number; hasNumber: boolean; occurrences: Occurrence[] };
};

export type FeedbackSource = "delivery" | "content" | "debrief";
export type FeedbackKind = "issue" | "strength";
export const DIMENSIONS = [
  "relevance",
  "structure",
  "specificity",
  "impact",
  "conciseness",
  "delivery",
  "debrief",
] as const;
export type Dimension = (typeof DIMENSIONS)[number];
export type Severity = "high" | "medium" | "low";

export type FeedbackItemInput = {
  source: FeedbackSource;
  kind: FeedbackKind;
  dimension: Dimension;
  tag: string;
  severity: Severity;
  quote: string;
  startMs: number;
  endMs: number;
  /** narration = the candidate retelling the interview (Speak debrief) */
  speaker?: "candidate" | "interviewer" | "narration" | null;
  why: string;
  fix: string;
};

export type ApiError = { code: string; message: string; retryable: boolean };
