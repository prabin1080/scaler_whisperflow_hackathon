// Tag catalogue: every feedback item carries one of these tags, and the
// progress page counts them across sessions.

export type TagDef = {
  id: string;
  label: string;
  /** completes "In 4 of your last 5 sessions, you …" */
  pattern: string;
  /** intent to practise when the user taps "Practise now" from a pattern */
  practiseIntent?: string;
};

export const TAGS: TagDef[] = [
  { id: "salary_no_number", label: "No number on salary", pattern: "avoided giving a number when asked about salary", practiseIntent: "expected_ctc" },
  { id: "rambling_intro", label: "Long intro", pattern: "ran past the time limit on “Tell me about yourself”", practiseIntent: "tmay" },
  { id: "long_answer", label: "Answer ran long", pattern: "had to be stopped because an answer ran long" },
  { id: "underselling", label: "Underselling", pattern: "played down your own work (“just”, “only”, “helped with”)" },
  { id: "long_pause", label: "Long pause", pattern: "went silent for more than a few seconds mid-answer" },
  { id: "filler_heavy", label: "Many fillers", pattern: "leaned on fillers like “basically” or “um” while finding your next point" },
  { id: "we_not_i", label: "“We”, not “I”", pattern: "said “we” but rarely “I” when describing your own work" },
  { id: "hedging", label: "Hedging", pattern: "softened commitments with phrases like “I’ll try” or “sort of”" },
  { id: "apologising", label: "Apologising", pattern: "apologised during an answer" },
  { id: "no_measurable_impact", label: "No measurable result", pattern: "described your work without a measurable result" },
  { id: "vague_answer", label: "Vague answer", pattern: "stayed general instead of giving one concrete example" },
  { id: "unstructured", label: "No clear structure", pattern: "answered without a clear structure (situation → action → result)" },
  { id: "dodged_question", label: "Didn’t answer directly", pattern: "didn’t directly answer the question that was asked" },
  { id: "negative_about_employer", label: "Negative about employer", pattern: "sounded negative about a past employer when explaining why you’re leaving", practiseIntent: "why_leaving" },
  { id: "gap_defensive", label: "Gap explanation", pattern: "sounded unsure or defensive explaining your career gap", practiseIntent: "career_gap" },
  { id: "pace_hard_to_follow", label: "Pace", pattern: "spoke at a pace that may have been hard to follow" },
  { id: "off_topic", label: "Off topic", pattern: "drifted away from what the question asked" },
  { id: "no_research", label: "No company research", pattern: "didn’t connect your answer to the company or role" },
  { id: "strength", label: "Strength", pattern: "" },
  { id: "other", label: "Other", pattern: "" },
];

export const TAG_IDS = TAGS.map((t) => t.id) as [string, ...string[]];
export const TAG_BY_ID: Record<string, TagDef> = Object.fromEntries(TAGS.map((t) => [t.id, t]));

/** Tags the LLM may emit for content feedback (delivery tags are computed in code). */
export const CONTENT_TAGS = [
  "vague_answer",
  "no_measurable_impact",
  "unstructured",
  "dodged_question",
  "negative_about_employer",
  "gap_defensive",
  "off_topic",
  "no_research",
  "underselling",
  "salary_no_number",
  "rambling_intro",
  "strength",
  "other",
] as const;

export type SessionTagRow = { sessionId: string; createdAt: Date | string; isDemo: boolean; tags: string[] };

export type Pattern = {
  tag: string;
  label: string;
  sentence: string;
  sessionsWithTag: number;
  sessionsConsidered: number;
  sessionIds: string[];
};

/**
 * Counts, per tag, how many of the last `window` sessions contain it.
 * Only tags seen in at least `minSessions` sessions become a pattern.
 */
export function computePatterns(rows: SessionTagRow[], window = 5, minSessions = 2): Pattern[] {
  const recent = [...rows]
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, window);
  const counts = new Map<string, string[]>();
  for (const r of recent) {
    for (const tag of new Set(r.tags)) {
      if (tag === "strength" || tag === "other" || !TAG_BY_ID[tag]) continue;
      counts.set(tag, [...(counts.get(tag) ?? []), r.sessionId]);
    }
  }
  const n = recent.length;
  return [...counts.entries()]
    .filter(([, ids]) => ids.length >= minSessions)
    .map(([tag, ids]) => ({
      tag,
      label: TAG_BY_ID[tag].label,
      sentence: `In ${ids.length} of your last ${n} session${n === 1 ? "" : "s"}, you ${TAG_BY_ID[tag].pattern}.`,
      sessionsWithTag: ids.length,
      sessionsConsidered: n,
      sessionIds: ids,
    }))
    .sort((a, b) => b.sessionsWithTag - a.sessionsWithTag || a.tag.localeCompare(b.tag));
}
