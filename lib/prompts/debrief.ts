// Post-interview debrief: where it likely went wrong, three fixes, and the
// questions to practise. Works on a spoken narration or a two-speaker script.

import { z } from "zod";
import { llmAdapter } from "../adapters/llm";
import { CONTENT_TAGS } from "../analysis/tags";
import { INTENTS, type DebriefMode } from "../types";
import { COACH_POLICY } from "./common";

const DebriefSchema = z.object({
  interviewer_speaker: z
    .string()
    .nullable()
    .describe("Only for diarised scripts: the speaker label (e.g. 'speaker_0') that is the interviewer, else null"),
  summary: z.string().describe("Two hedged sentences on how the interview likely went"),
  failure_points: z
    .array(
      z.object({
        title: z.string().describe("Short headline, e.g. 'The salary answer had no number'"),
        hypothesis: z.string().describe("Hedged explanation ('may have', 'likely', 'it's possible that'), grounded in the quote"),
        quote: z.string().describe("Exact consecutive words from the script/narration (4-25 words)"),
        speaker: z.string().describe("Who said the quote: 'candidate', 'interviewer', 'narration', or a speaker label for diarised scripts"),
        why: z.string().describe("Why this moment likely mattered to the interviewer"),
        tag: z.enum(CONTENT_TAGS),
        fix_index: z.number().int().min(0).max(2).describe("Which of the three fixes (0, 1 or 2) addresses this moment"),
      }),
    )
    .describe("1-4 moments, most likely first. Hedged, evidence-based. Never claim certainty about what the interviewer thought."),
  fixes: z
    .array(
      z.object({
        title: z.string(),
        action: z.string().describe("What to do differently next time, concretely"),
        exercise: z.string().describe("A short practice exercise for this week"),
      }),
    )
    .describe("Exactly 3 fixes"),
  questions_asked: z
    .array(
      z.object({
        text: z.string().describe("The interview question as the interviewer would ask it"),
        intent: z.enum(INTENTS),
        interviewer_quote: z.string().nullable().describe("For two-speaker scripts: the interviewer's exact words asking it; else null"),
        went_badly: z.boolean(),
      }),
    )
    .describe("The questions that were asked (max 8), in order"),
});
export type DebriefOutput = z.infer<typeof DebriefSchema>;

export async function analyzeDebrief(args: {
  mode: DebriefMode;
  role?: string;
  company?: string;
  /** narration transcript with markers (speak) or a speaker-labelled script (live/upload) */
  script: string;
  diarised?: boolean;
  signals?: string;
}): Promise<DebriefOutput> {
  const source =
    args.mode === "speak"
      ? `The candidate is describing, from memory, a real interview they just had. This is their own retelling, not a recording of the interview. Quotes must come from this narration (speaker "narration").`
      : args.diarised
        ? `This is a diarised transcript of a recorded real interview. Speaker labels are anonymous; work out which label is the interviewer (the one asking questions) and set interviewer_speaker. Use the raw labels in 'speaker'.`
        : `This is a transcript of a recorded real interview. INTERVIEWER audio came from the meeting tab and CANDIDATE audio from the candidate's microphone.`;

  return llmAdapter().generate({
    task: "debrief",
    system: `${COACH_POLICY}\n\nYou are debriefing a REAL interview that already happened. Be kind and specific: the candidate may be anxious about the outcome. You cannot know what the interviewer thought — always hedge ("likely", "may have") and tie each point to quoted evidence.`,
    effort: "high",
    maxTokens: 12000,
    schema: DebriefSchema,
    prompt: `${source}
Role: ${args.role || "unknown"}; company: ${args.company || "unknown"}.
${args.signals ? `Signals computed by code: ${args.signals}\n` : ""}
"""
${args.script}
"""

Find where it likely went wrong (1-4 moments), give exactly three fixes, and list the questions that were asked so the candidate can practise them. Do not comment on delivery details like accent, grammar or fluency.`,
    mock: () => ({
      interviewer_speaker: args.diarised ? "speaker_0" : null,
      summary: "The interview likely went well on background but may have stalled on the salary and project questions.",
      failure_points: [
        {
          title: "The salary answer had no number",
          hypothesis: "Saying 'as per company standards' may have made it harder for them to judge fit, and it likely invited a lower offer.",
          quote: firstWords(args.script, /as per company standards/i, 4) ?? firstWords(args.script, null, 8)!,
          speaker: args.mode === "speak" ? "narration" : args.diarised ? "speaker_1" : "candidate",
          why: "Hiring managers often use the CTC answer to check whether the budget fits.",
          tag: "salary_no_number" as const,
          fix_index: 0,
        },
      ],
      fixes: [
        { title: "Anchor salary with a range", action: "Give a range based on current CTC and market data.", exercise: "Say your range out loud three times today." },
        { title: "Lead with a number", action: "Open project answers with the result and a number.", exercise: "Rewrite your top project as one sentence with one number." },
        { title: "Frame why you're leaving forward", action: "Talk about what you're moving towards, not away from.", exercise: "Record a 30-second 'why I'm leaving' answer with no complaints." },
      ],
      questions_asked: [
        { text: "Why did you leave your last job?", intent: "why_leaving" as const, interviewer_quote: args.mode === "speak" ? null : "Why did you leave your last job?", went_badly: true },
        { text: "What is your expected CTC?", intent: "expected_ctc" as const, interviewer_quote: args.mode === "speak" ? null : "What is your expected CTC?", went_badly: true },
        { text: "Tell me about a project you worked on.", intent: "role_specific" as const, interviewer_quote: null, went_badly: true },
      ],
    }),
  });
}

function firstWords(script: string, near: RegExp | null, n: number): string | null {
  const plain = script.replace(/\[\d+:\d{2}\]\s*/g, "").replace(/^\s*(INTERVIEWER|CANDIDATE|speaker_\d+):\s*/gm, "");
  const idx = near ? plain.search(near) : 0;
  if (idx < 0) return null;
  return plain
    .slice(idx)
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, n)
    .join(" ");
}
