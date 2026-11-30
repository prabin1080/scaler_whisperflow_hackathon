// Turns delivery metrics into feedback items with exact quotes, timestamps,
// why-it-matters and a concrete fix. Pure templates, no LLM.

import type { DeliveryMetrics, FeedbackItemInput, Intent, Word } from "../types";
import { fmtTime, windowAround } from "./align";
import { densestWindow, isDisfluencySound, spokenWords } from "./metrics";
import { STRONG_MINIMISERS, normToken } from "./lexicons";

export const THRESHOLDS = {
  fillerMinCount: 5,
  fillerMinPerMin: 4,
  hedgeMinCount: 2,
  weMinCount: 3,
  weMaxIRatio: 0.25,
  minimiserMinCount: 3,
  paceFastWpm: 190,
  paceSlowWpm: 90,
  paceMinWords: 40,
};

type Ctx = {
  intent?: Intent | null;
  answerLimitS: number;
  interrupted?: boolean;
  speaker?: "candidate" | "interviewer" | null;
};

const secs = (ms: number) => `${Math.round(ms / 100) / 10} s`;

export function deliveryItems(allWords: Word[], m: DeliveryMetrics, ctx: Ctx): FeedbackItemInput[] {
  const words = spokenWords(allWords);
  const items: FeedbackItemInput[] = [];
  if (words.length === 0) return items;
  const speaker = ctx.speaker ?? "candidate";
  const base = { source: "delivery" as const, kind: "issue" as const, dimension: "delivery" as const, speaker };

  // Fillers ---------------------------------------------------------------
  const countable = m.fillers.preserved ? m.fillers.occurrences : m.fillers.occurrences.filter((o) => !isDisfluencySound(o));
  if (countable.length >= THRESHOLDS.fillerMinCount && m.fillers.perMin >= THRESHOLDS.fillerMinPerMin) {
    const cluster = densestWindow(countable);
    const w = windowAround(words, cluster[0].wordIndex, cluster[cluster.length - 1].wordEnd, 2, 2, 20)!;
    const top = Object.entries(m.fillers.byWord)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 2)
      .map(([k]) => `“${k}”`)
      .join(" and ");
    items.push({
      ...base,
      tag: "filler_heavy",
      severity: countable.length >= 10 ? "high" : "medium",
      quote: w.text,
      startMs: w.startMs,
      endMs: w.endMs,
      why: `${countable.length} fillers in this answer (mostly ${top}), ${cluster.length} of them within ten seconds here. Fillers usually appear while you search for the next point, and they make the point itself harder to hear.`,
      fix: `Swap each filler for a silent one-beat pause. Exercise: re-answer this question and, each time you feel ${top} coming, close your mouth and breathe once instead. Aim for 3 or fewer.`,
    });
  }

  // Long pauses (mid-answer) ----------------------------------------------
  const mid = m.pauses.items.filter((p) => p.position === "mid").sort((a, b) => b.durationMs - a.durationMs);
  if (mid.length > 0) {
    const p = mid[0];
    const w = windowAround(words, p.afterWordIndex, p.afterWordIndex + 1, 4, 3, 14)!;
    items.push({
      ...base,
      tag: "long_pause",
      severity: p.durationMs >= 6000 ? "high" : "medium",
      quote: w.text,
      startMs: w.startMs,
      endMs: w.endMs,
      why: `You went silent for ${secs(p.durationMs)} after “${words[p.afterWordIndex].text}”${mid.length > 1 ? ` (${mid.length} pauses over ${secs(m.pauses.thresholdMs)} in total)` : ""}. A short pause to think is fine; a long one mid-sentence can read as being stuck, and on a video call the interviewer may jump in.`,
      fix: `Buy thinking time out loud instead of in silence: “Let me take a second to pick the best example.” Then use a simple frame (situation, what I did, result) so you always know what comes next.`,
    });
  }

  // Hedges ------------------------------------------------------------------
  if (m.hedges.count >= THRESHOLDS.hedgeMinCount) {
    const h = m.hedges.occurrences[0];
    const w = windowAround(words, h.wordIndex, h.wordEnd, 4, 4)!;
    const list = [...new Set(m.hedges.occurrences.map((o) => `“${o.text.toLowerCase()}”`))].slice(0, 3).join(", ");
    items.push({
      ...base,
      tag: "hedging",
      severity: m.hedges.count >= 4 ? "medium" : "low",
      quote: w.text,
      startMs: w.startMs,
      endMs: w.endMs,
      why: `You softened ${m.hedges.count} statements (${list}). Hedges make solid work sound uncertain, and interviewers often take them at face value.`,
      fix: `Say the claim plainly, then add the evidence: “I will deliver this by Friday, because…” instead of “I’ll try to…”. Re-answer and remove every hedge you can.`,
    });
  }

  // Apologies -----------------------------------------------------------------
  if (m.apologies.count >= 1) {
    const a = m.apologies.occurrences[0];
    const w = windowAround(words, a.wordIndex, a.wordEnd, 3, 4)!;
    items.push({
      ...base,
      tag: "apologising",
      severity: "low",
      quote: w.text,
      startMs: w.startMs,
      endMs: w.endMs,
      why: `You apologised ${m.apologies.count === 1 ? "once" : `${m.apologies.count} times`} mid-answer. Apologies pull attention to the stumble rather than your point.`,
      fix: `If you lose your thread, just restart the sentence: “Let me put that more simply.” No apology needed.`,
    });
  }

  // We vs I -------------------------------------------------------------------
  if (
    ctx.intent !== "expected_ctc" &&
    m.pronouns.we >= THRESHOLDS.weMinCount &&
    (m.pronouns.iRatio ?? 0) <= THRESHOLDS.weMaxIRatio
  ) {
    const o = m.pronouns.weOccurrences[0];
    const w = windowAround(words, o.wordIndex, o.wordEnd, 1, 8)!;
    items.push({
      ...base,
      dimension: "specificity",
      tag: "we_not_i",
      severity: "high",
      quote: w.text,
      startMs: w.startMs,
      endMs: w.endMs,
      why: `You said “we” ${m.pronouns.we} times and “I” ${m.pronouns.i} time${m.pronouns.i === 1 ? "" : "s"}. The interviewer is hiring you, not your team, and can’t tell what you personally did.`,
      fix: `Keep the team context in one line, then switch to “I”: “We were launching X. I owned the pricing analysis — I built…”. Re-answer and say “I” at least three times.`,
    });
  }

  // Minimisers ----------------------------------------------------------------
  const strong = m.minimisers.occurrences.filter((o) => STRONG_MINIMISERS.has(o.text.split(" ").map(normToken).join(" ")));
  if (m.minimisers.count >= THRESHOLDS.minimiserMinCount || strong.length >= 1) {
    const o = strong[0] ?? m.minimisers.occurrences[0];
    const w = windowAround(words, o.wordIndex, o.wordEnd, 3, 6)!;
    items.push({
      ...base,
      dimension: "impact",
      tag: "underselling",
      severity: strong.length >= 1 ? "medium" : "low",
      quote: w.text,
      startMs: w.startMs,
      endMs: w.endMs,
      why: `Words like “${o.text.toLowerCase()}” shrink your contribution${m.minimisers.count > 1 ? ` (${m.minimisers.count} minimisers in this answer)` : ""}. Interviewers usually take you at your word, so if you sound small, the work sounds small.`,
      fix: `Replace “helped with” or “just” with the verb for what you actually did: “I built”, “I analysed”, “I led”. If it was shared work, name your part exactly.`,
    });
  }

  // Pace (only when it likely hurts comprehension) ----------------------------
  if (m.wpm !== null && m.wordCount >= THRESHOLDS.paceMinWords && (m.wpm > THRESHOLDS.paceFastWpm || m.wpm < THRESHOLDS.paceSlowWpm)) {
    const fast = m.wpm > THRESHOLDS.paceFastWpm;
    const w = windowAround(words, 0, 0, 0, 12)!;
    items.push({
      ...base,
      tag: "pace_hard_to_follow",
      severity: "low",
      quote: w.text,
      startMs: w.startMs,
      endMs: w.endMs,
      why: fast
        ? `At about ${m.wpm} words a minute, a listener on a patchy call may miss key details. This is about the listener's comprehension, not your ability.`
        : `At about ${m.wpm} words a minute with long gaps, the listener may lose the thread between ideas.`,
      fix: fast
        ? `Pause briefly after each key number or result, so it lands before you move on.`
        : `Plan your three points before you start, so each sentence leads into the next.`,
    });
  }

  // Salary without a number ----------------------------------------------------
  if (ctx.intent === "expected_ctc" && !m.numbers.hasNumber) {
    const w = windowAround(words, 0, 0, 0, 14)!;
    items.push({
      ...base,
      dimension: "relevance",
      tag: "salary_no_number",
      severity: "high",
      quote: w.text,
      startMs: w.startMs,
      endMs: w.endMs,
      why: `You didn't give a number. “As per company standards” or “I'm flexible” usually leads to a lower offer, or to the interviewer pressing you anyway.`,
      fix: `Research the band for this role and give a range anchored on your current CTC: “I'm currently at 9 LPA; for this role I'm looking at 12 to 14, depending on the overall structure.”`,
    });
  }

  // Too long ------------------------------------------------------------------------
  const tooLong = ctx.interrupted || m.durationMs > ctx.answerLimitS * 1000;
  if (tooLong) {
    const at = words.findIndex((w) => w.startMs >= Math.min(60000, ctx.answerLimitS * 1000 * 0.7));
    const idx = at >= 0 ? at : Math.max(0, words.length - 10);
    const w = windowAround(words, idx, idx, 0, 12)!;
    const isIntro = ctx.intent === "tmay";
    items.push({
      ...base,
      dimension: "conciseness",
      tag: isIntro ? "rambling_intro" : "long_answer",
      severity: "medium",
      quote: w.text,
      startMs: w.startMs,
      endMs: w.endMs,
      why: `This answer ran past ${ctx.answerLimitS} s${ctx.interrupted ? " and the interviewer had to stop you" : ""}. By ${fmtTime(w.startMs)} you were still going, and the key point risks getting lost.`,
      fix: isIntro
        ? `Use present → past → future in about 60 seconds: what you do now (one line), two proof points with numbers, and why this role is next.`
        : `Lead with the outcome in one sentence, then give two supporting details. Stop there and let them ask for more.`,
    });
  }

  return items;
}
