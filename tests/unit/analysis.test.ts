import { describe, expect, it } from "vitest";
import { alignQuote, fmtTime } from "@/lib/analysis/align";
import { computeDeltas } from "@/lib/analysis/deltas";
import { deliveryItems } from "@/lib/analysis/deliveryItems";
import { violatesFeedbackPolicy } from "@/lib/analysis/guards";
import { interviewerSilences, mergeTracks } from "@/lib/analysis/merge";
import { computeMetrics } from "@/lib/analysis/metrics";
import { synthWords } from "@/lib/analysis/synth";
import { computePatterns } from "@/lib/analysis/tags";

describe("alignQuote", () => {
  const words = synthWords("So basically we improved the retention funnel by 12 percent, I think, in Q3.");
  it("aligns an exact quote and returns verbatim text with timestamps", () => {
    const a = alignQuote("we improved the retention funnel", words)!;
    expect(a.text).toBe("we improved the retention funnel");
    expect(a.startMs).toBe(words[2].startMs);
    expect(a.endMs).toBe(words[6].endMs);
  });
  it("tolerates punctuation, case and a small paraphrase", () => {
    const a = alignQuote("\"We improved retention funnel by 12 percent\"", words)!;
    expect(a).not.toBeNull();
    expect(a.text).toContain("improved the retention funnel by 12 percent");
  });
  it("rejects quotes that are not in the transcript", () => {
    expect(alignQuote("I led a team of ten engineers", words)).toBeNull();
  });
});

describe("guards", () => {
  it("blocks accent / fluency / grammar commentary", () => {
    expect(violatesFeedbackPolicy("Work on your accent")).toBe(true);
    expect(violatesFeedbackPolicy("Your pronunciation of data")).toBe(true);
    expect(violatesFeedbackPolicy("Improve your fluency")).toBe(true);
    expect(violatesFeedbackPolicy("Mother tongue influence")).toBe(true);
    expect(violatesFeedbackPolicy("Give one number for impact")).toBe(false);
  });
});

describe("deliveryItems", () => {
  it("flags salary with no number, with a verbatim quote and timestamp", () => {
    const w = synthWords("I am flexible, as per company standards, whatever is fair");
    const items = deliveryItems(w, computeMetrics(w, { pauseThresholdMs: 3000 }), { intent: "expected_ctc", answerLimitS: 90 });
    const salary = items.find((i) => i.tag === "salary_no_number")!;
    expect(salary).toBeDefined();
    expect(salary.quote.startsWith("I am flexible")).toBe(true);
    expect(salary.startMs).toBe(w[0].startMs);
    expect(salary.fix.length).toBeGreaterThan(20);
  });

  it("flags long pauses and we-not-I and every item passes the policy guard", () => {
    const w = synthWords(
      "We launched the app and we [pause 6] grew it and our team handled pricing and we basically um like basically um shipped basically um",
    );
    const items = deliveryItems(w, computeMetrics(w, { pauseThresholdMs: 3000 }), { intent: "role_specific", answerLimitS: 90 });
    const tags = items.map((i) => i.tag);
    expect(tags).toContain("long_pause");
    expect(tags).toContain("we_not_i");
    expect(tags).toContain("filler_heavy");
    for (const i of items) {
      expect(violatesFeedbackPolicy(i.why, i.fix)).toBe(false);
      expect(i.quote.length).toBeGreaterThan(0);
    }
  });

  it("does not count um/uh when the provider dropped them", () => {
    const w = synthWords("um uh um uh um uh I did it");
    const metrics = computeMetrics(w, { pauseThresholdMs: 3000, fillersPreserved: false });
    expect(deliveryItems(w, metrics, { answerLimitS: 90 }).find((i) => i.tag === "filler_heavy")).toBeUndefined();
  });

  it("flags a rambling intro when interrupted", () => {
    const w = synthWords("I am a product analyst ".repeat(40));
    const items = deliveryItems(w, computeMetrics(w, { pauseThresholdMs: 3000 }), { intent: "tmay", answerLimitS: 30, interrupted: true });
    expect(items.map((i) => i.tag)).toContain("rambling_intro");
  });
});

describe("deltas", () => {
  it("reports fillers 9 → 2, longest pause and added number", () => {
    const before = computeMetrics(synthWords("um uh um basically um uh actually um like it went [pause 7] well"), { pauseThresholdMs: 3000 });
    const after = computeMetrics(synthWords("It cut churn by 12 percent um uh"), { pauseThresholdMs: 3000 });
    const { deltas, resolved, stillPresent } = computeDeltas(before, after, ["filler_heavy", "long_pause"], ["filler_heavy"]);
    const f = deltas.find((d) => d.key === "fillers")!;
    expect(f.before).toBe("9");
    expect(f.after).toBe("2");
    expect(f.direction).toBe("better");
    expect(deltas.find((d) => d.key === "longest_pause")!.before).toBe("7 s");
    expect(deltas.find((d) => d.key === "numbers")!.direction).toBe("better");
    expect(resolved).toEqual(["long_pause"]);
    expect(stillPresent).toEqual(["filler_heavy"]);
  });
});

describe("patterns", () => {
  it("produces 'In 4 of your last 5 sessions…'", () => {
    const rows = [1, 2, 3, 4, 5, 6].map((i) => ({
      sessionId: `s${i}`,
      createdAt: new Date(2026, 10, i),
      isDemo: i < 5,
      tags: i === 2 || i === 1 ? ["long_pause"] : ["salary_no_number", "long_pause"],
    }));
    const p = computePatterns(rows);
    const salary = p.find((x) => x.tag === "salary_no_number")!;
    expect(salary.sentence).toBe("In 4 of your last 5 sessions, you avoided giving a number when asked about salary.");
    expect(salary.sessionsConsidered).toBe(5);
  });
});

describe("merge", () => {
  it("interleaves two tracks into speaker turns with offsets and finds interviewer silences", () => {
    const interviewer = synthWords("Why are you leaving your current job?", { startMs: 0 });
    const candidate = synthWords("Growth mostly. I want bigger scope.", { startMs: 3500 });
    const { turns } = mergeTracks([
      { speaker: "interviewer", words: interviewer, offsetMs: 0 },
      { speaker: "candidate", words: candidate, offsetMs: 200 },
    ]);
    expect(turns.map((t) => t.speaker)).toEqual(["interviewer", "candidate"]);
    expect(turns[1].startMs).toBe(3700);
    const late = synthWords("Okay.", { startMs: turns[1].endMs + 6000 });
    const merged = mergeTracks([
      { speaker: "interviewer", words: [...interviewer, ...late], offsetMs: 0 },
      { speaker: "candidate", words: candidate, offsetMs: 200 },
    ]);
    expect(interviewerSilences(merged.turns)[0].durationMs).toBeGreaterThanOrEqual(5000);
  });
  it("formats m:ss", () => {
    expect(fmtTime(65000)).toBe("1:05");
  });
});

import { enforceQuestionPlan } from "@/lib/prompts/questions";
import { DEFAULT_CONFIG } from "@/lib/types";

describe("question plan", () => {
  it("always has 5 questions with TMAY first and CTC last, gap and dread included", () => {
    const plan = enforceQuestionPlan([], { ...DEFAULT_CONFIG, hasGap: true, dreads: ["Tell me about a failure"] }, null);
    expect(plan).toHaveLength(5);
    expect(plan.map((q) => q.intent)).toEqual(["tmay", "why_leaving", "career_gap", "dreaded", "expected_ctc"]);
    expect(plan[3].text).toBe("Tell me about a failure");
  });
  it("does not duplicate a dread that is already a required question", () => {
    const plan = enforceQuestionPlan([], { ...DEFAULT_CONFIG, dreads: ["Why are you leaving?", "Expected salary"] }, null);
    expect(plan.map((q) => q.intent)).toEqual(["tmay", "why_leaving", "role_specific", "behavioural", "expected_ctc"]);
  });
  it("keeps LLM wording when the intent is present", () => {
    const plan = enforceQuestionPlan([{ intent: "tmay", text: "Introduce yourself in two minutes." }], DEFAULT_CONFIG, null);
    expect(plan[0].text).toBe("Introduce yourself in two minutes.");
  });
});
