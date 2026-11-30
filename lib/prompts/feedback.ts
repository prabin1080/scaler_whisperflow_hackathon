// Content feedback for one question thread (main answer + any follow-up).
// The LLM supplies quotes as text; code aligns them to word timestamps.

import { z } from "zod";
import { llmAdapter } from "../adapters/llm";
import { alignQuote, transcriptWithMarkers } from "../analysis/align";
import { isEmptyPraise, violatesFeedbackPolicy } from "../analysis/guards";
import { CONTENT_TAGS } from "../analysis/tags";
import { spokenWords } from "../analysis/metrics";
import type { DeliveryMetrics, FeedbackItemInput, Intent, SessionConfig, Word } from "../types";
import { ROUND_LABEL } from "../types";
import { COACH_POLICY } from "./common";

const ItemSchema = z.object({
  dimension: z.enum(["relevance", "structure", "specificity", "impact", "conciseness"]),
  tag: z.enum(CONTENT_TAGS),
  kind: z.enum(["issue", "strength"]),
  severity: z.enum(["high", "medium", "low"]),
  answer: z.number().int().describe("Which answer the quote comes from: 1 = main answer, 2 = follow-up answer"),
  quote: z.string().describe("4-20 consecutive words copied verbatim from that answer"),
  why: z.string().describe("Why this matters to the interviewer, 1-2 sentences, specific to this answer"),
  fix: z.string().describe("A concrete fix or exercise for the next attempt, using the candidate's own material"),
});

const FeedbackSchema = z.object({
  verdicts: z.object({
    relevance: z.string(),
    structure: z.string(),
    specificity: z.string(),
    impact: z.string(),
    conciseness: z.string(),
  }).describe("One short, specific sentence per dimension"),
  items: z.array(ItemSchema).describe("2-5 items, most important first; at most one strength"),
  better_outline: z.array(z.string()).describe("3 short bullets: how a stronger version of THIS answer could flow, using their own facts"),
});

export type ThreadPart = {
  attemptId: string;
  label: "main" | "followup" | "interrupt";
  question: string;
  words: Word[];
  metrics: DeliveryMetrics;
};

export type ContentResult = {
  verdicts: Record<string, string>;
  betterOutline: string[];
  items: (FeedbackItemInput & { attemptId: string })[];
  dropped: number;
};

function metricsSummary(m: DeliveryMetrics): string {
  return `duration ${Math.round(m.durationMs / 1000)}s, ${m.wordCount} words, fillers ${m.fillers.count}, longest pause ${Math.round(m.pauses.longestMs / 100) / 10}s, I/we ${m.pronouns.i}/${m.pronouns.we}, numbers used ${m.numbers.count}, hedges ${m.hedges.count}, minimisers ${m.minimisers.count}`;
}

export async function analyzeContent(args: {
  cfg: SessionConfig;
  intent: Intent | null;
  parts: ThreadPart[];
  previousTags?: string[];
}): Promise<ContentResult> {
  const { cfg, parts } = args;
  const main = parts[0];
  const follow = parts[1];
  const prompt = `Interview: ${ROUND_LABEL[cfg.round]} for ${cfg.role || "an unspecified role"} at ${cfg.company || "an unspecified company"}.
Candidate background: ${cfg.background || "not given"}.

QUESTION (intent: ${args.intent ?? "unknown"}): "${main.question}"
ANSWER 1 (main answer) — delivery metrics computed by code, for your reference only: ${metricsSummary(main.metrics)}
"""
${transcriptWithMarkers(main.words)}
"""
${
  follow
    ? `\nFOLLOW-UP ${follow.label === "interrupt" ? "(the interviewer cut the answer short at the time limit)" : "QUESTION"}: "${follow.question}"
ANSWER 2 (follow-up answer):
"""
${transcriptWithMarkers(follow.words)}
"""\n`
    : ""
}${args.previousTags?.length ? `\nThis is a re-take. Issues found in the previous attempt: ${args.previousTags.join(", ")}. Say clearly whether each is now fixed, and focus on what is left.\n` : ""}
Assess relevance, structure, specificity, measurable impact and conciseness. Delivery (fillers, pauses, pace) is handled separately in code — do not create items about it.
Tags: use salary_no_number if they avoid giving a number for CTC; negative_about_employer for blaming a past employer or manager; gap_defensive for an apologetic or evasive gap explanation; underselling when they shrink their own contribution; rambling_intro for an unfocused 'tell me about yourself'; strength only for a genuinely strong, quoted moment.
Quotes in [m:ss] markers are not part of the words — never include markers in quotes.`;

  const out = await llmAdapter().generate({
    task: "feedback",
    system: COACH_POLICY,
    effort: "medium",
    maxTokens: 8000,
    schema: FeedbackSchema,
    prompt,
    mock: () => mockFeedback(parts),
  });

  const items: ContentResult["items"] = [];
  let dropped = 0;
  for (const it of out.items) {
    // Align against the answer the model named; fall back to the other answer.
    const primary = it.answer === 2 && follow ? follow : main;
    const other = follow ? (primary === main ? follow : main) : null;
    let target = primary;
    let aligned = alignQuote(it.quote, primary.words);
    if (!aligned && other) {
      aligned = alignQuote(it.quote, other.words);
      target = other;
    }
    if (!aligned || violatesFeedbackPolicy(it.why, it.fix) || (it.kind === "strength" && isEmptyPraise(it.why))) {
      dropped++;
      continue;
    }
    items.push({
      attemptId: target.attemptId,
      source: "content",
      kind: it.kind,
      dimension: it.dimension,
      tag: it.kind === "strength" ? "strength" : it.tag,
      severity: it.kind === "strength" ? "low" : it.severity,
      quote: aligned.text,
      startMs: aligned.startMs,
      endMs: aligned.endMs,
      speaker: "candidate",
      why: it.why,
      fix: it.fix,
    });
  }
  const verdicts = Object.fromEntries(Object.entries(out.verdicts).filter(([, v]) => !violatesFeedbackPolicy(v)));
  return { verdicts, betterOutline: out.better_outline.filter((b) => !violatesFeedbackPolicy(b)).slice(0, 4), items, dropped };
}

function mockFeedback(parts: ThreadPart[]): z.infer<typeof FeedbackSchema> {
  const w = spokenWords(parts[0].words);
  const q = (from: number, n: number) => w.slice(from, from + n).map((x) => x.text).join(" ");
  const items: z.infer<typeof ItemSchema>[] = [
    {
      dimension: "specificity",
      tag: "vague_answer",
      kind: "issue",
      severity: "high",
      answer: 1,
      quote: q(0, Math.min(8, w.length)),
      why: "This opens with a general statement, so the interviewer has no concrete example to hold on to.",
      fix: "Start with one specific project: what the problem was, what you did, and the result, in three sentences.",
    },
  ];
  if (w.length > 14) {
    items.push({
      dimension: "impact",
      tag: "no_measurable_impact",
      kind: "issue",
      severity: "medium",
      answer: 1,
      quote: q(Math.max(0, w.length - 8), 8),
      why: "The result is described without any number, so the impact is hard to judge.",
      fix: "Add one measurable outcome: time saved, revenue, users, or a percentage change.",
    });
  }
  return {
    verdicts: {
      relevance: "The answer addresses the question.",
      structure: "There is no clear situation, action and result.",
      specificity: "It stays general rather than naming one example.",
      impact: "No measurable outcome is given.",
      conciseness: "Reasonable length.",
    },
    items,
    better_outline: ["Situation in one line", "What you personally did", "The result with a number"],
  };
}
