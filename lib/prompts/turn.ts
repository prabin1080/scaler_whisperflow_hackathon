// Decides whether the interviewer asks ONE probing follow-up after an answer.

import { z } from "zod";
import { llmAdapter } from "../adapters/llm";
import type { DeliveryMetrics, Intent } from "../types";
import { COACH_POLICY } from "./common";

export const PROBE_REASONS = ["vague", "no_numbers", "we_not_i", "dodged", "none"] as const;
export type ProbeReason = (typeof PROBE_REASONS)[number];

const TurnSchema = z.object({
  should_probe: z.boolean(),
  reason: z.enum(PROBE_REASONS),
  probe: z.string().describe("The follow-up question, spoken by the interviewer. One or two short sentences. Empty if no probe."),
});

export type TurnDecision = { probe: string | null; reason: ProbeReason };

export const CTC_PROBE = "Could you give me a number, or a range?";

export async function decideProbe(args: {
  question: string;
  intent: Intent | null;
  transcript: string;
  metrics: DeliveryMetrics;
}): Promise<TurnDecision> {
  const { metrics: m } = args;
  // Deterministic rule: salary question with no number always gets pressed.
  if (args.intent === "expected_ctc") {
    return m.numbers.hasNumber ? { probe: null, reason: "none" } : { probe: CTC_PROBE, reason: "no_numbers" };
  }
  const signals = {
    has_number: m.numbers.hasNumber,
    i_count: m.pronouns.i,
    we_count: m.pronouns.we,
    word_count: m.wordCount,
  };
  try {
    const out = await llmAdapter().generate({
      task: "turn",
      system: `${COACH_POLICY}\n\nRight now you are the INTERVIEWER in a live mock interview. Decide whether to ask ONE probing follow-up, the way a sharp but polite Indian interviewer would.`,
      effort: "low",
      maxTokens: 1500,
      schema: TurnSchema,
      prompt: `Question asked: "${args.question}" (intent: ${args.intent ?? "unknown"})
Candidate's answer (transcribed speech):
"""${args.transcript}"""

Signals computed from the transcript: ${JSON.stringify(signals)}

Probe (should_probe=true) if ANY of these hold:
- vague: no concrete example, situation or detail;
- no_numbers: describes work or results but gives no number, scale or measurable outcome (only where numbers would be natural);
- we_not_i: talks about "we"/"the team" but never says what they personally did;
- dodged: does not actually answer the question asked.
Otherwise should_probe=false and reason "none".
If probing, quote a few of their words naturally, e.g. "You said 'we improved the funnel'. What did you personally do, and by how much did it improve?" Keep it under 30 words. Do not give feedback or praise.`,
      mock: () => {
        const weNotI = m.pronouns.we >= 2 && m.pronouns.i === 0;
        if (!m.numbers.hasNumber || weNotI) {
          return {
            should_probe: true,
            reason: weNotI ? ("we_not_i" as const) : ("no_numbers" as const),
            probe: weNotI
              ? "You mentioned what the team did. What did you personally do, and what was the result?"
              : "Can you put a number on that? What changed, and by how much?",
          };
        }
        return { should_probe: false, reason: "none" as const, probe: "" };
      },
    });
    return out.should_probe && out.probe.trim() ? { probe: out.probe.trim(), reason: out.reason } : { probe: null, reason: "none" };
  } catch (e) {
    // Never block the interview on the LLM: skip the probe and move on.
    console.error("[rewind] probe decision failed; skipping follow-up", e);
    return { probe: null, reason: "none" };
  }
}
