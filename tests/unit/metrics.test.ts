import { describe, expect, it } from "vitest";
import { computeMetrics, findFillers } from "@/lib/analysis/metrics";
import { synthWords } from "@/lib/analysis/synth";
import type { Word } from "@/lib/types";

const m = (text: string, pause = 3000) => computeMetrics(synthWords(text), { pauseThresholdMs: pause });

describe("fillers", () => {
  it("counts the spec list including Hinglish and Devanagari", () => {
    const r = m("Um so basically I, uh, actually you know matlab मतलब I built it");
    expect(r.fillers.byWord).toMatchObject({ um: 1, basically: 1, uh: 1, actually: 1, "you know": 1, matlab: 1, "मतलब": 1 });
    expect(r.fillers.count).toBe(7);
  });

  it("treats 'like' as a filler only in filler positions", () => {
    const fillers = findFillers(synthWords("It was like really hard and I like data and it looks like a funnel and I would like to join"));
    expect(fillers.map((f) => f.text)).toEqual(["like"]);
  });

  it("does not count 'do you know' as a filler", () => {
    expect(m("do you know the answer").fillers.count).toBe(0);
    expect(m("it was, you know, hard").fillers.count).toBe(1);
  });

  it("is case and punctuation insensitive", () => {
    expect(m("Basically, UM... Actually!").fillers.count).toBe(3);
  });
});

describe("pauses", () => {
  it("finds mid-answer pauses over the threshold and the longest one", () => {
    const r = m("I worked on [pause 4] the dashboard [pause 7.2] and it shipped");
    expect(r.pauses.count).toBe(2);
    expect(r.pauses.longestMs).toBeGreaterThanOrEqual(7200);
    expect(r.pauses.items.find((p) => p.durationMs >= 7200)?.position).toBe("mid");
  });

  it("respects a configurable threshold", () => {
    expect(m("I worked on [pause 4] the dashboard", 5000).pauses.count).toBe(0);
  });

  it("reports a slow start separately from mid pauses", () => {
    const words = synthWords("hello there", { startMs: 5000 });
    const r = computeMetrics(words, { pauseThresholdMs: 3000 });
    expect(r.pauses.count).toBe(0);
    expect(r.pauses.items[0].position).toBe("start");
    expect(r.pauses.timeToFirstWordMs).toBe(5000);
  });
});

describe("hedges, apologies, pronouns, minimisers, numbers", () => {
  it("finds hedges but not the noun use of 'kind of'", () => {
    const r = m("I'll try to finish it, it was sort of hard, what kind of tool, I'm not sure");
    expect(r.hedges.occurrences.map((o) => o.text.toLowerCase())).toEqual(["i'll try", "sort of", "i'm not sure"]);
  });

  it("counts apologies", () => {
    expect(m("Sorry, I mean, my bad").apologies.count).toBe(2);
  });

  it("computes I vs we including Hinglish", () => {
    const r = m("We built it, our team shipped, humne launch kiya and I led pricing");
    expect(r.pronouns.we).toBe(3);
    expect(r.pronouns.i).toBe(1);
    expect(r.pronouns.iRatio).toBe(0.25);
  });

  it("counts minimisers but not 'not only'", () => {
    const r = m("I just helped with the report, not only that but I only did QA");
    expect(r.minimisers.occurrences.map((o) => o.text.toLowerCase())).toEqual(["just", "helped with", "only"]);
  });

  it("detects numbers in digits, words and Indian units", () => {
    expect(m("I am looking for 12 LPA").numbers.hasNumber).toBe(true);
    expect(m("around fifteen lakh").numbers.count).toBe(2);
    expect(m("grew it by 30%").numbers.hasNumber).toBe(true);
    expect(m("as per company standards").numbers.hasNumber).toBe(false);
  });
});

describe("wpm and events", () => {
  it("ignores audio events and computes wpm over the speaking span", () => {
    const words: Word[] = [
      ...synthWords("one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen"),
      { text: "(laughs)", startMs: 100, endMs: 200, type: "event" },
    ];
    const r = computeMetrics(words, { pauseThresholdMs: 3000 });
    expect(r.wordCount).toBe(16);
    expect(r.wpm).toBeGreaterThan(100);
  });
});
