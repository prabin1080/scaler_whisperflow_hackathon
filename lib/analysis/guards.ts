// Hard guards on generated feedback. These run in code after the LLM, so a
// prompt slip can never reach the user.

const BANNED = [
  /\baccent(s|ed)?\b/i,
  /\bpronunc/i,
  /\bpronounc/i,
  /\bmother[\s-]?tongue\b/i,
  /\bMTI\b/,
  /\bnative\s+(english\s+)?speaker/i,
  /\bfluen(t|cy|tly)\b/i,
  /\bgrammar|grammatical/i,
  /\bvocabulary\b/i,
  /\byour english\b/i,
  /\benglish (skills|level|proficiency)\b/i,
  /\bintonation\b/i,
];

export function violatesFeedbackPolicy(...texts: (string | null | undefined)[]): boolean {
  const s = texts.filter(Boolean).join(" \n ");
  return BANNED.some((re) => re.test(s));
}

/** Generic praise with nothing specific in it. Used to drop empty strengths. */
const EMPTY_PRAISE = /^(great|good|nice|excellent|awesome|well done|amazing|fantastic)( job| work| answer)?[.!]*$/i;
export function isEmptyPraise(text: string): boolean {
  return EMPTY_PRAISE.test(text.trim());
}
