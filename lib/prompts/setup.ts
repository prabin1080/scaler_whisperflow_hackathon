import { z } from "zod";
import { llmAdapter } from "../adapters/llm";
import { ROUNDS, type Round } from "../types";
import { todayIST } from "./common";

// ---------------------------------------------------------------- step 1a: first utterance
const InitialSchema = z.object({
  role: z.string().describe("Job title being interviewed for, e.g. 'Product Analyst'. Empty string if not said."),
  company: z.string().describe("Company name, or a description like 'a fintech' if no name was given. Empty if not said."),
  round: z.enum(ROUNDS).nullable().describe("hr, hiring_manager or behavioural; null if unclear"),
  interview_date: z.string().nullable().describe("Resolved calendar date YYYY-MM-DD, or null if no date was mentioned"),
  date_text: z.string().nullable().describe("The words the user used for the date, e.g. 'on Thursday'"),
});
export type InitialSetup = z.infer<typeof InitialSchema>;

const SETUP_SYSTEM = `You extract interview details from what a job seeker said out loud. Speech may be Indian English or Hinglish and may contain filler words or transcription errors; interpret charitably but never invent details that were not said.`;

export function validateDate(iso: string | null): string | null {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const today = new Date(todayIST().iso + "T00:00:00Z").getTime();
  const d = new Date(iso + "T00:00:00Z").getTime();
  if (Number.isNaN(d)) return null;
  const days = (d - today) / 86400000;
  return days >= -1 && days <= 180 ? iso : null;
}

/** Fallback for the mock adapter: resolve "on <weekday>" to the next such day. */
export function nextWeekday(name: string, fromIso = todayIST().iso): string | null {
  const days = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
  const idx = days.indexOf(name.toLowerCase());
  if (idx < 0) return null;
  const d = new Date(fromIso + "T00:00:00Z");
  const delta = (idx - d.getUTCDay() + 7) % 7 || 7;
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

export async function extractInitial(transcript: string): Promise<InitialSetup> {
  const { iso, weekday } = todayIST();
  const out = await llmAdapter().generate({
    task: "setup_extract",
    system: SETUP_SYSTEM,
    effort: "low",
    maxTokens: 2000,
    schema: InitialSchema,
    prompt: `Today is ${weekday}, ${iso} (India time). Resolve relative dates ("Thursday" means the next Thursday after today; "tomorrow"; "next week Monday").
Round mapping: "HR", "screening" -> hr; "hiring manager", "HM", "manager round", "technical with manager" -> hiring_manager; "behavioural", "culture fit", "values" -> behavioural.

What the user said:
"""${transcript}"""`,
    mock: () => {
      const lower = transcript.toLowerCase();
      const wd = lower.match(/(monday|tuesday|wednesday|thursday|friday|saturday|sunday)/)?.[1];
      const round: Round | null = lower.includes("hiring manager") ? "hiring_manager" : lower.includes("hr") ? "hr" : lower.includes("behav") ? "behavioural" : null;
      return {
        role: lower.includes("product analyst") ? "Product Analyst" : "",
        company: lower.includes("fintech") ? "a fintech" : "",
        round,
        interview_date: wd ? nextWeekday(wd) : null,
        date_text: wd ? `on ${wd[0].toUpperCase()}${wd.slice(1)}` : null,
      };
    },
  });
  return { ...out, interview_date: validateDate(out.interview_date) };
}

// ---------------------------------------------------------------- step 1b: follow-up answers
const ProfileSchema = z.object({
  background: z.string().describe("1-2 sentence summary of current role, experience and domain, in the user's own terms"),
  has_gap: z.boolean().describe("true only if the user described a career gap or a period without a job"),
  gap_details: z.string().describe("Short description of the gap (length, reason) or empty string"),
  dreads: z.array(z.string()).describe("The questions or topics the user dreads, each phrased as a short interview question"),
});
export type Profile = z.infer<typeof ProfileSchema>;

export const SETUP_FOLLOWUPS = [
  { key: "setup_background", text: "Tell me briefly about your background. What do you do now, and for how long?" },
  { key: "setup_gap", text: "Is there a career gap or a job switch you're worried they'll ask about?" },
  { key: "setup_dread", text: "And which question do you dread the most?" },
] as const;

export async function extractProfile(answers: { background: string; gap: string; dread: string }): Promise<Profile> {
  return llmAdapter().generate({
    task: "setup_profile",
    system: SETUP_SYSTEM,
    effort: "low",
    maxTokens: 2000,
    schema: ProfileSchema,
    prompt: `The user answered three spoken questions.

Q: ${SETUP_FOLLOWUPS[0].text}
A: """${answers.background}"""

Q: ${SETUP_FOLLOWUPS[1].text}
A: """${answers.gap}"""

Q: ${SETUP_FOLLOWUPS[2].text}
A: """${answers.dread}"""`,
    mock: () => ({
      background: answers.background.slice(0, 200),
      has_gap: /gap|break|off|months/i.test(answers.gap) && !/^\s*no\b/i.test(answers.gap),
      gap_details: /gap|break|off|months/i.test(answers.gap) ? answers.gap.slice(0, 160) : "",
      dreads: [
        ...(/salary|ctc|pay/i.test(answers.dread) ? ["What is your expected CTC?"] : []),
        ...(/leav/i.test(answers.dread) ? ["Why are you leaving your current job?"] : []),
        ...(!/salary|ctc|pay|leav/i.test(answers.dread) && answers.dread.trim() ? [answers.dread.trim()] : []),
      ],
    }),
  });
}
