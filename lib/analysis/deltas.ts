// Before/after comparison for "Say it again". Deterministic.

import type { DeliveryMetrics } from "../types";
import { TAG_BY_ID } from "./tags";

export type Delta = {
  key: string;
  label: string;
  before: string;
  after: string;
  direction: "better" | "worse" | "same" | "neutral";
};

const s = (ms: number) => `${Math.round(ms / 1000)} s`;

function cmp(before: number, after: number, lowerIsBetter: boolean): Delta["direction"] {
  if (before === after) return "same";
  return (after < before) === lowerIsBetter ? "better" : "worse";
}

export function computeDeltas(
  a: DeliveryMetrics,
  b: DeliveryMetrics,
  tagsBefore: string[] = [],
  tagsAfter: string[] = [],
): { deltas: Delta[]; resolved: string[]; stillPresent: string[]; newIssues: string[] } {
  const deltas: Delta[] = [];
  deltas.push({
    key: "fillers",
    label: "Fillers",
    before: String(a.fillers.count),
    after: String(b.fillers.count),
    direction: cmp(a.fillers.count, b.fillers.count, true),
  });
  deltas.push({
    key: "longest_pause",
    label: "Longest pause",
    before: a.pauses.longestMs ? s(a.pauses.longestMs) : "none",
    after: b.pauses.longestMs ? s(b.pauses.longestMs) : "none",
    direction: cmp(Math.round(a.pauses.longestMs / 1000), Math.round(b.pauses.longestMs / 1000), true),
  });
  if (a.numbers.hasNumber !== b.numbers.hasNumber || b.numbers.count !== a.numbers.count) {
    deltas.push({
      key: "numbers",
      label: "Numbers used",
      before: String(a.numbers.count),
      after: String(b.numbers.count),
      direction: !a.numbers.hasNumber && b.numbers.hasNumber ? "better" : cmp(a.numbers.count, b.numbers.count, false),
    });
  }
  deltas.push({
    key: "duration",
    label: "Length",
    before: s(a.durationMs),
    after: s(b.durationMs),
    direction: "neutral",
  });
  if (a.hedges.count || b.hedges.count) {
    deltas.push({ key: "hedges", label: "Hedges", before: String(a.hedges.count), after: String(b.hedges.count), direction: cmp(a.hedges.count, b.hedges.count, true) });
  }
  if (a.minimisers.count || b.minimisers.count) {
    deltas.push({
      key: "minimisers",
      label: "Minimisers (“just”, “helped with”)",
      before: String(a.minimisers.count),
      after: String(b.minimisers.count),
      direction: cmp(a.minimisers.count, b.minimisers.count, true),
    });
  }
  if (a.pronouns.we + a.pronouns.i + b.pronouns.we + b.pronouns.i > 0) {
    deltas.push({
      key: "i_we",
      label: "“I” vs “we”",
      before: `${a.pronouns.i} / ${a.pronouns.we}`,
      after: `${b.pronouns.i} / ${b.pronouns.we}`,
      direction: cmp(a.pronouns.iRatio ?? 0, b.pronouns.iRatio ?? 0, false),
    });
  }

  const ignore = new Set(["strength", "other"]);
  const A = new Set(tagsBefore.filter((t) => !ignore.has(t)));
  const B = new Set(tagsAfter.filter((t) => !ignore.has(t)));
  const resolved = [...A].filter((t) => !B.has(t));
  const stillPresent = [...A].filter((t) => B.has(t));
  const newIssues = [...B].filter((t) => !A.has(t));
  return { deltas, resolved, stillPresent, newIssues };
}

export function tagLabel(tag: string): string {
  return TAG_BY_ID[tag]?.label ?? tag;
}
