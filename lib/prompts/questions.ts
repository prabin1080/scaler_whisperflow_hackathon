import { z } from "zod";
import { llmAdapter } from "../adapters/llm";
import { INTENTS, ROUND_LABEL, type Intent, type Round, type SessionConfig } from "../types";
import { COACH_POLICY } from "./common";

export type PlannedQuestion = { intent: Intent; text: string };

const QuestionsSchema = z.object({
  questions: z
    .array(
      z.object({
        intent: z.enum(INTENTS),
        text: z.string().describe("The question exactly as the interviewer would say it aloud. One or two short sentences."),
      }),
    )
    .describe("Exactly 5 questions in the order they will be asked"),
  dread_covered_by: z
    .enum(INTENTS)
    .nullable()
    .describe("If the candidate's dreaded question is the same as one of the required questions, which intent covers it; else null"),
});

const BANK: Record<Exclude<Intent, "dreaded">, (r: Round) => string> = {
  tmay: () => "Let's start. Tell me about yourself.",
  why_leaving: () => "Why are you looking to leave your current role?",
  career_gap: () => "I see a gap in your career. Can you walk me through it?",
  expected_ctc: () => "What is your expected CTC for this role?",
  role_specific: (r) =>
    r === "hr"
      ? "Why do you want to join us, and why this role?"
      : "Walk me through a project where your work changed a decision. What exactly did you do?",
  behavioural: () => "Tell me about a time you disagreed with your manager. What did you do?",
};

export function fallbackQuestion(intent: Intent, round: Round, dreads: string[] = []): string {
  if (intent === "dreaded") return dreads[0] ?? BANK.role_specific(round);
  return BANK[intent](round);
}

/** Maps a dreaded question onto a required intent when they are the same thing. */
export function dreadIntent(dread: string): Intent | null {
  const d = dread.toLowerCase();
  if (/\b(ctc|salary|package|compensation|expected|pay)\b/.test(d)) return "expected_ctc";
  if (/leav|switch|quit|resign/.test(d)) return "why_leaving";
  if (/\bgap\b|break|career break/.test(d)) return "career_gap";
  if (/yourself|introduce|introduction/.test(d)) return "tmay";
  return null;
}

/**
 * Required intents in priority order: tmay, why_leaving, career_gap (if a gap),
 * expected_ctc, then the user's dread (unless already covered), then a
 * round-specific question. Always exactly 5. TMAY first, CTC last.
 */
export function enforceQuestionPlan(draft: PlannedQuestion[], cfg: SessionConfig, dreadCoveredBy: Intent | null): PlannedQuestion[] {
  const roundExtra: Intent = cfg.round === "behavioural" ? "behavioural" : "role_specific";
  const wanted: Intent[] = ["tmay", "why_leaving"];
  if (cfg.hasGap) wanted.push("career_gap");
  const required = wanted.concat("expected_ctc");
  const uncovered = cfg.dreads.filter((d) => {
    const i = dreadIntent(d);
    return !(i && required.includes(i));
  });
  // Trust the model when it says the (single) dread is one of the required questions.
  const llmSaysCovered = cfg.dreads.length === 1 && dreadCoveredBy !== null && required.includes(dreadCoveredBy);
  const hasDread = uncovered.length > 0 && !llmSaysCovered;
  if (hasDread) wanted.push("dreaded");
  while (wanted.length < 4) wanted.push(wanted.includes(roundExtra) ? (roundExtra === "behavioural" ? "role_specific" : "behavioural") : roundExtra);
  wanted.push("expected_ctc");

  const pool = [...draft];
  const take = (intent: Intent): PlannedQuestion => {
    const i = pool.findIndex((q) => q.intent === intent && q.text.trim().length > 5);
    if (i >= 0) return pool.splice(i, 1)[0];
    return { intent, text: fallbackQuestion(intent, cfg.round, uncovered) };
  };
  return wanted.slice(0, 5).map(take);
}

export async function planQuestions(cfg: SessionConfig): Promise<PlannedQuestion[]> {
  try {
    const out = await llmAdapter().generate({
      task: "questions",
      system: `${COACH_POLICY}\n\nRight now you are the INTERVIEWER: a polite, experienced Indian interviewer. Ask natural, concise questions, the way they are actually asked in Indian interviews.`,
      effort: "low",
      maxTokens: 3000,
      schema: QuestionsSchema,
      prompt: `Plan a ${ROUND_LABEL[cfg.round]} mock interview.

Role: ${cfg.role || "not specified"}
Company: ${cfg.company || "not specified"}
Candidate background: ${cfg.background || "not given"}
Career gap: ${cfg.hasGap ? cfg.gapDetails || "yes" : "none"}
Questions they dread: ${cfg.dreads.join(" | ") || "none given"}

Write exactly 5 questions:
1. intent "tmay": Tell me about yourself (first).
2. intent "why_leaving": why they are leaving / want to switch.
${cfg.hasGap ? '3. intent "career_gap": ask about the gap, neutrally and respectfully.\n' : ""}- intent "dreaded": the question they dread, phrased naturally — unless it is the same as one of the required questions (then set dread_covered_by and use a round-appropriate question instead, intent "${cfg.round === "behavioural" ? "behavioural" : "role_specific"}").
- Fill any remaining slot with a ${cfg.round === "behavioural" ? "behavioural (STAR-style)" : cfg.round === "hr" ? "motivation / fit" : "role-specific, evidence-seeking"} question for this role (intent "${cfg.round === "behavioural" ? "behavioural" : "role_specific"}").
- Last: intent "expected_ctc": ask their expected CTC.`,
      mock: () => ({
        questions: [
          { intent: "tmay" as const, text: "Let's start. Tell me about yourself." },
          { intent: "why_leaving" as const, text: "Why are you looking to leave your current company?" },
          ...(cfg.hasGap ? [{ intent: "career_gap" as const, text: "I noticed a gap on your CV. What were you doing during that time?" }] : []),
          { intent: "role_specific" as const, text: `As a ${cfg.role || "candidate"}, tell me about one analysis that changed a decision.` },
          { intent: "expected_ctc" as const, text: "What is your expected CTC?" },
        ],
        dread_covered_by: cfg.dreads.some((d) => /ctc|salary/i.test(d)) ? ("expected_ctc" as const) : null,
      }),
    });
    return enforceQuestionPlan(out.questions, cfg, out.dread_covered_by);
  } catch (e) {
    console.error("[rewind] question planning failed, using fixed bank", e);
    return enforceQuestionPlan([], cfg, null);
  }
}
