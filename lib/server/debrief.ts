// Post-interview debrief pipeline.
//   speak  : one narration track (the candidate retelling the interview)
//   live   : two tracks from desktop tab capture: interviewer (tab) + candidate (mic)
//   upload : one mixed file, diarised by the STT provider
// After a successful analysis the interviewer's audio is deleted and only the
// quoted excerpts are kept.

import { and, eq, isNull, lt, sql } from "drizzle-orm";
import { sttAdapter, type SttResult } from "../adapters/stt";
import { alignQuote, fmtTime, transcriptWithMarkers } from "../analysis/align";
import { deliveryItems } from "../analysis/deliveryItems";
import { violatesFeedbackPolicy } from "../analysis/guards";
import { groupTurns, interviewerSilences, labelDiarised, mergeTracks, turnsToScript, type SpeakerWord, type Turn } from "../analysis/merge";
import { computeMetrics, spokenWords } from "../analysis/metrics";
import { TAG_BY_ID } from "../analysis/tags";
import { env } from "../config";
import { db } from "../db/client";
import { attempts, feedbackItems, questions, sessions, type SessionRow } from "../db/schema";
import { AppError } from "../errors";
import { analyzeDebrief, type DebriefOutput } from "../prompts/debrief";
import { storage } from "../storage";
import type { DebriefMode, FeedbackItemInput, Intent, Word } from "../types";

export type DebriefFileRole = "narration" | "interviewer" | "candidate" | "mixed";
export type DebriefFile = { role: DebriefFileRole; path: string; mime: string; durationMs?: number; offsetMs?: number };

export type DebriefResult = {
  status: "waiting" | "analyzing" | "complete" | "failed";
  files: DebriefFile[];
  claimedAt?: string;
  error?: string;
  summary?: string;
  fixes?: DebriefOutput["fixes"];
  failurePoints?: { itemId: string; title: string }[];
  questions?: { questionId: string; text: string; intent: Intent; wentBadly: boolean; hasBefore: boolean }[];
  interviewerSilences?: { atMs: number; durationMs: number }[];
  assumedInterviewer?: string | null;
  droppedQuotes?: number;
};

export const REQUIRED_FILES: Record<DebriefMode, DebriefFileRole[]> = {
  speak: ["narration"],
  live: ["interviewer", "candidate"],
  upload: ["mixed"],
};

const MOCK_HINT: Record<DebriefFileRole, string> = {
  narration: "debrief",
  interviewer: "debrief_interviewer",
  candidate: "debrief_candidate",
  mixed: "debrief_mixed",
};

const ANCHOR_TEXT: Record<DebriefMode, string> = {
  speak: "How did the interview go? Walk me through it.",
  live: "Recorded interview",
  upload: "Uploaded interview recording",
};

function resultOf(s: SessionRow): DebriefResult {
  return (s.result as DebriefResult | null) ?? { status: "waiting", files: [] };
}

async function setResult(id: string, patch: Partial<DebriefResult>, extra: Partial<SessionRow> = {}) {
  await db
    .update(sessions)
    .set({ result: sql`coalesce(${sessions.result}, '{}'::jsonb) || ${JSON.stringify(patch)}::jsonb`, ...extra })
    .where(eq(sessions.id, id));
}

/** Atomically marks the debrief as analysing; returns false if another run holds a fresh claim. */
async function claim(id: string, force: boolean): Promise<boolean> {
  const rows = await db.execute<{ id: string }>(sql`
    update sessions
       set result = coalesce(result, '{}'::jsonb) || jsonb_build_object('status', 'analyzing', 'claimedAt', now(), 'error', null),
           status = 'analyzing'
     where id = ${id}
       and (${force}
            or coalesce(result->>'status', 'waiting') <> 'analyzing'
            or (result->>'claimedAt')::timestamptz < now() - interval '5 minutes')
    returning id`);
  return rows.length > 0;
}

async function transcribe(f: DebriefFile, diarize: boolean): Promise<SttResult> {
  const stt = sttAdapter();
  const store = storage();
  // Remote providers can fetch big files themselves from a signed URL.
  if (env.storageProvider === "supabase" && stt.id !== "mock") {
    const url = await store.signedDownloadUrl(f.path, 3600);
    return stt.transcribe({ url, mimeType: f.mime, diarize, hint: MOCK_HINT[f.role] });
  }
  const bytes = await store.get(f.path);
  return stt.transcribe({ bytes, mimeType: f.mime, diarize, hint: MOCK_HINT[f.role] });
}

/** Groups diarised words by raw provider label, for the LLM to pick the interviewer. */
function diarisedScript(words: Word[]): string {
  const lines: string[] = [];
  let cur: { spk: string; start: number; text: string[] } | null = null;
  for (const w of spokenWords(words)) {
    const spk = w.speaker ?? "speaker_0";
    if (!cur || cur.spk !== spk) {
      if (cur) lines.push(`[${fmtTime(cur.start)}] ${cur.spk}: ${cur.text.join(" ")}`);
      cur = { spk, start: w.startMs, text: [] };
    }
    cur.text.push(w.text);
  }
  if (cur) lines.push(`[${fmtTime(cur.start)}] ${cur.spk}: ${cur.text.join(" ")}`);
  return lines.join("\n");
}

/** Fallback when the model doesn't name one: the speaker who asks the most questions. */
function guessInterviewer(words: Word[]): string {
  const q = new Map<string, number>();
  for (const w of spokenWords(words)) if (w.text.endsWith("?")) q.set(w.speaker ?? "speaker_0", (q.get(w.speaker ?? "speaker_0") ?? 0) + 1);
  return [...q.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "speaker_0";
}

/** The candidate's answer to a question: their words between the end of the question and the interviewer's next turn. */
function answerAfter(turns: Turn[], questionEndMs: number): SpeakerWord[] {
  const out: SpeakerWord[] = [];
  for (const t of turns) {
    if (t.endMs <= questionEndMs) continue;
    if (t.speaker === "interviewer" && t.startMs > questionEndMs) {
      if (out.length) break;
      continue;
    }
    if (t.speaker === "candidate") out.push(...t.words.filter((w) => w.startMs >= questionEndMs - 200));
  }
  return out;
}

export async function runDebrief(sessionId: string, force = false): Promise<void> {
  const s = await db.query.sessions.findFirst({ where: eq(sessions.id, sessionId) });
  if (!s || s.kind !== "debrief") return;
  const mode: DebriefMode = s.config.debriefMode ?? "speak";
  const files = resultOf(s).files;
  if (!(await claim(sessionId, force))) return;

  try {
    const byRole = (r: DebriefFileRole) => files.find((f) => f.role === r);
    for (const r of REQUIRED_FILES[mode]) if (!byRole(r)) throw new AppError("BAD_REQUEST", { message: `Missing the ${r} recording.` });

    // Re-runs start clean: remove everything a previous run created.
    await db.delete(questions).where(eq(questions.sessionId, sessionId));

    const [anchor] = await db
      .insert(questions)
      .values({ sessionId, position: 0, kind: "debrief", intent: null, text: ANCHOR_TEXT[mode] })
      .returning();
    const pauseThresholdMs = s.config.pauseThresholdS * 1000;
    const cfg = { role: s.config.role, company: s.config.company };

    // ---------------------------------------------------------- per mode
    type TrackAttempt = { id: string; words: Word[]; speaker: string };
    const tracks: Record<string, TrackAttempt> = {};
    let out: DebriefOutput;
    let turns: Turn[] = [];
    let timeline: SpeakerWord[] = [];
    let candidateOffset = 0;
    let assumedInterviewer: string | null = null;
    let silences: { atMs: number; durationMs: number }[] = [];
    let fillersPreserved = true;
    let provider = "";

    let anchorAttempts = 0;
    const insertAttempt = async (v: { track: "candidate" | "interviewer" | "mixed"; file: DebriefFile; words: Word[]; metricsWords?: Word[] }) => {
      const mw = v.metricsWords ?? v.words;
      const [row] = await db
        .insert(attempts)
        .values({
          questionId: anchor.id,
          sessionId,
          attemptNo: ++anchorAttempts,
          audioPath: v.file.path,
          mime: v.file.mime,
          durationMs: v.file.durationMs ?? (mw.length ? mw[mw.length - 1].endMs : null),
          track: v.track,
          words: v.words,
          transcript: spokenWords(v.words).map((w) => w.text).join(" "),
          metrics: computeMetrics(mw, { pauseThresholdMs, durationMs: v.file.durationMs, fillersPreserved }),
          sttProvider: provider,
          fillersPreserved,
          status: "analyzed",
        })
        .returning();
      return row;
    };

    if (mode === "speak") {
      const f = byRole("narration")!;
      const r = await transcribe(f, false);
      if (!spokenWords(r.words).length) throw new AppError("STT_NO_SPEECH");
      fillersPreserved = r.fillersPreserved;
      provider = r.provider;
      const a = await insertAttempt({ track: "candidate", file: f, words: r.words });
      tracks.narration = { id: a.id, words: r.words, speaker: "narration" };
      out = await analyzeDebrief({ mode, ...cfg, script: transcriptWithMarkers(r.words) });
    } else if (mode === "live") {
      const fi = byRole("interviewer")!;
      const fc = byRole("candidate")!;
      const [ri, rc] = await Promise.all([transcribe(fi, false), transcribe(fc, false)]);
      if (!spokenWords(rc.words).length && !spokenWords(ri.words).length) throw new AppError("STT_NO_SPEECH");
      fillersPreserved = rc.fillersPreserved;
      provider = rc.provider;
      const base = Math.min(fi.offsetMs ?? 0, fc.offsetMs ?? 0);
      const oi = (fi.offsetMs ?? 0) - base;
      candidateOffset = (fc.offsetMs ?? 0) - base;
      const merged = mergeTracks([
        { speaker: "interviewer", words: ri.words, offsetMs: oi },
        { speaker: "candidate", words: rc.words, offsetMs: candidateOffset },
      ]);
      turns = merged.turns;
      timeline = merged.words;
      silences = interviewerSilences(turns).map((x) => ({ atMs: x.afterCandidateTurnEndMs, durationMs: x.durationMs }));
      const ca = await insertAttempt({ track: "candidate", file: fc, words: rc.words });
      const ia = await insertAttempt({ track: "interviewer", file: fi, words: ri.words });
      tracks.candidate = { id: ca.id, words: rc.words, speaker: "candidate" };
      tracks.interviewer = { id: ia.id, words: ri.words, speaker: "interviewer" };
      const cm = computeMetrics(rc.words, { pauseThresholdMs, fillersPreserved });
      const signals = [
        silences.length
          ? `The interviewer stayed silent for 3+ seconds after the candidate finished ${silences.length} time(s): ${silences.map((x) => `${fmtTime(x.atMs)} (${(x.durationMs / 1000).toFixed(0)} s)`).join(", ")}.`
          : "",
        `Candidate: ${cm.fillers.count} fillers, longest pause ${(cm.pauses.longestMs / 1000).toFixed(1)} s, ${cm.numbers.count} numbers used.`,
      ]
        .filter(Boolean)
        .join(" ");
      out = await analyzeDebrief({ mode, ...cfg, script: turnsToScript(turns, fmtTime), diarised: false, signals });
    } else {
      const f = byRole("mixed")!;
      const r = await transcribe(f, true);
      if (!spokenWords(r.words).length) throw new AppError("STT_NO_SPEECH");
      fillersPreserved = r.fillersPreserved;
      provider = r.provider;
      out = await analyzeDebrief({ mode, ...cfg, script: diarisedScript(r.words), diarised: true });
      const speakers = new Set(spokenWords(r.words).map((w) => w.speaker ?? "speaker_0"));
      assumedInterviewer = out.interviewer_speaker && speakers.has(out.interviewer_speaker) ? out.interviewer_speaker : guessInterviewer(r.words);
      timeline = labelDiarised(r.words, assumedInterviewer);
      turns = groupTurns(timeline);
      silences = interviewerSilences(turns).map((x) => ({ atMs: x.afterCandidateTurnEndMs, durationMs: x.durationMs }));
      const candidateWords = timeline.filter((w) => w.speaker === "candidate");
      const a = await insertAttempt({ track: "mixed", file: f, words: timeline, metricsWords: candidateWords });
      tracks.mixed = { id: a.id, words: timeline, speaker: "mixed" };
    }

    // ---------------------------------------------------------- failure points → feedback items
    const items: (FeedbackItemInput & { attemptId: string; title: string })[] = [];
    let dropped = 0;
    for (const fp of out.failure_points) {
      const spk = fp.speaker.toLowerCase();
      let target: TrackAttempt | undefined;
      let speaker: "candidate" | "interviewer" | "narration" = "candidate";
      if (mode === "speak") {
        target = tracks.narration;
        speaker = "narration";
      } else if (mode === "live") {
        target = spk.includes("interviewer") ? tracks.interviewer : tracks.candidate;
        speaker = spk.includes("interviewer") ? "interviewer" : "candidate";
      } else {
        target = tracks.mixed;
        speaker = spk === assumedInterviewer || spk.includes("interviewer") ? "interviewer" : "candidate";
      }
      let hit = target ? alignQuote(fp.quote, target.words) : null;
      if (!hit && mode === "live") {
        // the model may have mislabelled the speaker; try the other track
        const other = target === tracks.candidate ? tracks.interviewer : tracks.candidate;
        hit = alignQuote(fp.quote, other.words);
        if (hit) {
          target = other;
          speaker = other === tracks.interviewer ? "interviewer" : "candidate";
        }
      }
      if (!hit || !target || violatesFeedbackPolicy(fp.hypothesis, fp.why, fp.title)) {
        dropped++;
        continue;
      }
      items.push({
        attemptId: target.id,
        source: "debrief",
        kind: "issue",
        dimension: "debrief",
        title: fp.title,
        tag: TAG_BY_ID[fp.tag] ? fp.tag : "other",
        severity: "high",
        quote: hit.text,
        startMs: hit.startMs,
        endMs: hit.endMs,
        speaker,
        why: `${fp.hypothesis} ${fp.why}`.trim(),
        fix: out.fixes[fp.fix_index]?.action ?? matchFix(fp, out.fixes),
      });
    }
    const failurePoints: { itemId: string; title: string }[] = [];
    for (const { title, ...it } of items) {
      const [row] = await db.insert(feedbackItems).values({ ...it, sessionId }).returning({ id: feedbackItems.id });
      failurePoints.push({ itemId: row.id, title });
    }

    // ---------------------------------------------------------- questions to practise (+ real answer as "before")
    const qOut: NonNullable<DebriefResult["questions"]> = [];
    for (const [i, qa] of out.questions_asked.slice(0, 8).entries()) {
      const [q] = await db
        .insert(questions)
        .values({ sessionId, position: i + 1, kind: "debrief", intent: qa.intent, text: qa.text, reason: qa.went_badly ? "went_badly" : null })
        .returning();
      let hasBefore = false;
      if (mode !== "speak" && qa.interviewer_quote && timeline.length) {
        const iw = timeline.filter((w) => w.speaker === "interviewer");
        const hit = alignQuote(qa.interviewer_quote, iw, 0.7);
        const answer = hit ? answerAfter(turns, hit.endMs) : [];
        if (answer.length >= 3) {
          // timeline ms → position in the candidate's own recording
          const trackOffset = mode === "live" ? candidateOffset : 0;
          const first = answer[0].startMs - trackOffset;
          const last = answer[answer.length - 1].endMs - trackOffset;
          const clipStart = Math.max(0, first - 300);
          const clipEnd = last + 300;
          const words: Word[] = answer.map((w) => ({ text: w.text, type: w.type, startMs: w.startMs - trackOffset - clipStart, endMs: w.endMs - trackOffset - clipStart }));
          const metrics = computeMetrics(words, { pauseThresholdMs, fillersPreserved });
          const file = mode === "live" ? byRole("candidate")! : null;
          const [a] = await db
            .insert(attempts)
            .values({
              questionId: q.id,
              sessionId,
              attemptNo: 1,
              audioPath: file?.path ?? null, // uploads: deleted below (contains the interviewer)
              mime: file?.mime ?? null,
              clipStartMs: file ? clipStart : null,
              clipEndMs: file ? clipEnd : null,
              durationMs: clipEnd - clipStart,
              track: "candidate",
              words,
              transcript: words.map((w) => w.text).join(" "),
              metrics,
              sttProvider: provider,
              fillersPreserved,
              status: "analyzed",
              analysis: { source: "debrief_clip" },
            })
            .returning();
          const di = deliveryItems(words, metrics, { intent: qa.intent, answerLimitS: s.config.answerLimitS, interrupted: false })
            .filter((x) => !violatesFeedbackPolicy(x.why, x.fix))
            .map((x) => ({ ...x, attemptId: a.id, sessionId }));
          if (di.length) await db.insert(feedbackItems).values(di);
          hasBefore = true;
        }
      }
      qOut.push({ questionId: q.id, text: qa.text, intent: qa.intent, wentBadly: qa.went_badly, hasBefore });
    }

    await setResult(
      sessionId,
      {
        status: "complete",
        summary: out.summary,
        failurePoints,
        fixes: out.fixes.slice(0, 3),
        questions: qOut,
        interviewerSilences: silences,
        assumedInterviewer,
        droppedQuotes: dropped,
      },
      { status: "complete", completedAt: new Date() },
    );

    await deleteInterviewerAudio(sessionId);
  } catch (e) {
    console.error("[rewind] debrief failed", e);
    const err = e instanceof AppError ? e : null;
    await setResult(sessionId, { status: "failed", error: err?.message ?? "The debrief analysis didn't finish." }, { status: "failed" });
  }
}

/** Fallback when the model's fix_index is out of range: the fix sharing the most words. */
function matchFix(fp: DebriefOutput["failure_points"][number], fixes: DebriefOutput["fixes"]): string {
  if (!fixes.length) return "Practise this question out loud with Say it again.";
  const words = new Set(`${fp.title} ${fp.hypothesis}`.toLowerCase().match(/[a-z]{4,}/g) ?? []);
  let best = fixes[0];
  let bestScore = -1;
  for (const f of fixes) {
    const score = (`${f.title} ${f.action}`.toLowerCase().match(/[a-z]{4,}/g) ?? []).filter((w) => words.has(w)).length;
    if (score > bestScore) {
      best = f;
      bestScore = score;
    }
  }
  return best.action;
}

/**
 * Removes the interviewer's voice: the tab track (live) or the whole mixed
 * file (upload), plus the interviewer's words. Quoted excerpts in feedback
 * items are kept.
 */
export async function deleteInterviewerAudio(sessionId: string): Promise<void> {
  const s = await db.query.sessions.findFirst({ where: eq(sessions.id, sessionId) });
  if (!s || s.kind !== "debrief") return;
  const files = resultOf(s).files.filter((f) => f.role === "interviewer" || f.role === "mixed");
  if (!files.length) return;
  try {
    await storage().remove(files.map((f) => f.path));
  } catch (e) {
    // leave interviewerAudioDeletedAt unset so the 24 h purge retries
    console.error("[rewind] interviewer audio removal failed", e);
    return;
  }
  const rows = await db.query.attempts.findMany({ where: eq(attempts.sessionId, sessionId) });
  for (const a of rows) {
    const usesFile = a.audioPath && files.some((f) => f.path === a.audioPath);
    if (a.track === "interviewer") {
      await db.update(attempts).set({ audioPath: null, words: [], transcript: "" }).where(eq(attempts.id, a.id));
    } else if (a.track === "mixed") {
      const own = (a.words ?? []).filter((w) => w.speaker === "candidate");
      await db
        .update(attempts)
        .set({ audioPath: null, words: own, transcript: own.map((w) => w.text).join(" ") })
        .where(eq(attempts.id, a.id));
    } else if (usesFile) {
      await db.update(attempts).set({ audioPath: null, clipStartMs: null, clipEndMs: null }).where(eq(attempts.id, a.id));
    }
  }
  await db.update(sessions).set({ interviewerAudioDeletedAt: new Date() }).where(eq(sessions.id, sessionId));
}

/** Interviewer audio that was never analysed is not kept beyond 24 hours. */
export async function purgeStaleInterviewerAudio(): Promise<number> {
  const stale = await db.query.sessions.findMany({
    where: and(eq(sessions.kind, "debrief"), isNull(sessions.interviewerAudioDeletedAt), lt(sessions.createdAt, new Date(Date.now() - 24 * 3600 * 1000))),
  });
  let n = 0;
  for (const s of stale) {
    if (s.config.debriefMode === "live" || s.config.debriefMode === "upload") {
      await deleteInterviewerAudio(s.id);
      n++;
    }
  }
  return n;
}
