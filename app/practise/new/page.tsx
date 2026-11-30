"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { api, ApiError } from "@/client/api";
import { sayLine, stopPlayback, unlockAudio } from "@/client/player";
import type { Recording } from "@/client/recorder";
import { useRecorder } from "@/client/useRecorder";
import { Card, ErrorBox, MicButton, MicHelp, PrimaryButton, RecordingIndicator, SecondaryButton, Shell, Thinking } from "@/components/ui";
import { DEFAULT_CONFIG, ROUND_LABEL, ROUNDS, type Round, type SessionConfig } from "@/lib/types";

const FOLLOWUPS = [
  { key: "setup_background", text: "Tell me briefly about your background. What do you do now, and for how long?" },
  { key: "setup_gap", text: "Is there a career gap or a job switch you're worried they'll ask about?" },
  { key: "setup_dread", text: "And which question do you dread the most?" },
] as const;

type Initial = { role: string; company: string; round: Round | null; interview_date: string | null; date_text: string | null };
type Profile = { background: string; has_gap: boolean; gap_details: string; dreads: string[] };

type Phase =
  | { name: "intro" }
  | { name: "followup"; index: number; speaking: boolean }
  | { name: "summary" }
  | { name: "creating" };

async function transcribe(rec: Recording, hint: string): Promise<string> {
  const form = new FormData();
  form.set("audio", rec.blob, "setup.webm");
  form.set("hint", hint);
  const out = await api<{ text: string }>("/api/stt", { method: "POST", body: form });
  return out.text;
}

function fmtDate(iso: string | null) {
  if (!iso) return null;
  return new Date(iso + "T00:00:00").toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });
}

export default function SetupPage() {
  const router = useRouter();
  const rec = useRecorder();
  const [phase, setPhase] = useState<Phase>({ name: "intro" });
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ message: string; retry?: () => void } | null>(null);
  const [typed, setTyped] = useState(false);
  const [typedText, setTypedText] = useState("");
  const [initial, setInitial] = useState<Initial | null>(null);
  const answers = useRef<string[]>(["", "", ""]);
  const [cfg, setCfg] = useState<SessionConfig>(DEFAULT_CONFIG);
  const [dreadText, setDreadText] = useState("");
  const ttsCache = useRef<Record<string, string | null>>({});

  // Pre-fetch the follow-up voice lines so they play instantly.
  useEffect(() => {
    FOLLOWUPS.forEach((f) =>
      api<{ url: string | null }>("/api/tts", { method: "POST", json: { text: f.text } })
        .then((r) => (ttsCache.current[f.text] = r.url))
        .catch(() => (ttsCache.current[f.text] = null)),
    );
    return () => stopPlayback();
  }, []);

  async function askFollowup(index: number) {
    setPhase({ name: "followup", index, speaking: true });
    const f = FOLLOWUPS[index];
    await sayLine(f.text, ttsCache.current[f.text]);
    setPhase({ name: "followup", index, speaking: false });
  }

  async function handleInitial(text: string) {
    setBusy("Getting the details…");
    try {
      const out = await api<Initial>("/api/setup/extract", { method: "POST", json: { stage: "initial", transcript: text } });
      setInitial(out);
      setCfg((c) => ({ ...c, role: out.role, company: out.company, round: out.round ?? c.round, interviewDate: out.interview_date }));
      setBusy(null);
      await askFollowup(0);
    } catch (e) {
      setBusy(null);
      setError({ message: e instanceof ApiError ? e.message : "Something went wrong.", retry: () => handleInitial(text) });
    }
  }

  async function handleFollowupAnswer(index: number, text: string) {
    answers.current[index] = text;
    if (index < FOLLOWUPS.length - 1) return askFollowup(index + 1);
    setBusy("Putting your summary together…");
    try {
      const p = await api<Profile>("/api/setup/extract", {
        method: "POST",
        json: { stage: "profile", background: answers.current[0], gap: answers.current[1], dread: answers.current[2] },
      });
      setCfg((c) => ({ ...c, background: p.background, hasGap: p.has_gap, gapDetails: p.gap_details, dreads: p.dreads }));
      setDreadText(p.dreads.join("\n"));
      setBusy(null);
      setPhase({ name: "summary" });
    } catch (e) {
      setBusy(null);
      setError({ message: e instanceof ApiError ? e.message : "Something went wrong.", retry: () => handleFollowupAnswer(index, text) });
    }
  }

  async function onRecorded(r: Recording, hint: string, then: (text: string) => Promise<void>) {
    const run = async () => {
      setError(null);
      setBusy("Listening back…");
      let text: string;
      try {
        text = await transcribe(r, hint);
      } catch (e) {
        setBusy(null);
        setError({ message: e instanceof ApiError ? e.message : "Something went wrong.", retry: e instanceof ApiError && e.retryable ? run : undefined });
        return;
      }
      setBusy(null);
      await then(text);
    };
    await run();
  }

  async function toggleMic(hint: string, then: (text: string) => Promise<void>) {
    unlockAudio();
    stopPlayback();
    setError(null);
    if (rec.state === "recording") {
      const r = await rec.stop();
      if (r) await onRecorded(r, hint, then);
    } else {
      await rec.start();
    }
  }

  const recording = rec.state === "recording";

  // -------------------------------------------------------------- render
  if (phase.name === "summary" || phase.name === "creating") {
    return (
      <Shell title="Check your interview details" back={{ href: "/", label: "Home" }}>
        <SummaryCard cfg={cfg} setCfg={setCfg} dreadText={dreadText} setDreadText={setDreadText} />
        {error && <div className="mt-4"><ErrorBox message={error.message} onRetry={error.retry} /></div>}
        <PrimaryButton
          className="mt-6"
          disabled={phase.name === "creating"}
          data-testid="confirm-setup"
          onClick={async () => {
            unlockAudio();
            setPhase({ name: "creating" });
            setError(null);
            try {
              const config = { ...cfg, dreads: dreadText.split("\n").map((d) => d.trim()).filter(Boolean) };
              const { id } = await api<{ id: string }>("/api/sessions", { method: "POST", json: { config } });
              router.push(`/practise/${id}`);
            } catch (e) {
              setPhase({ name: "summary" });
              setError({ message: e instanceof ApiError ? e.message : "Couldn't start the interview." });
            }
          }}
        >
          {phase.name === "creating" ? "Preparing your interviewer…" : "Start mock interview"}
        </PrimaryButton>
      </Shell>
    );
  }

  const inFollowup = phase.name === "followup";
  const prompt = inFollowup ? FOLLOWUPS[phase.index].text : "Tell me about your interview.";
  const hint = inFollowup ? FOLLOWUPS[phase.index].key : "setup";
  const then = inFollowup ? (t: string) => handleFollowupAnswer(phase.index, t) : handleInitial;

  return (
    <Shell back={{ href: "/", label: "Home" }}>
      <div className="flex flex-1 flex-col gap-6">
        <div>
          {inFollowup && <p className="mb-1 text-sm font-semibold uppercase tracking-wide text-muted">Question {phase.index + 1} of 3</p>}
          <h1 className="text-[1.6rem] font-bold leading-tight" aria-live="polite">
            {prompt}
          </h1>
          {!inFollowup && (
            <p className="mt-2 text-lg text-muted">
              For example: “Product Analyst interview at a fintech on Thursday, hiring manager round.” Hinglish is fine.
            </p>
          )}
        </div>

        {initial && inFollowup && (
          <Card className="text-base">
            <p className="font-semibold">Got it:</p>
            <p>
              {[initial.role, initial.company, initial.round && ROUND_LABEL[initial.round], fmtDate(initial.interview_date)].filter(Boolean).join(" · ") ||
                "We'll confirm the details at the end."}
            </p>
          </Card>
        )}

        {error && <ErrorBox message={error.message} onRetry={error.retry} />}
        {rec.micError && <MicHelp error={rec.micError} onRetry={() => toggleMic(hint, then)} />}

        {typed ? (
          <form
            className="flex flex-col gap-3"
            onSubmit={async (e) => {
              e.preventDefault();
              const t = typedText.trim();
              if (!t) return;
              setTypedText("");
              await then(t);
            }}
          >
            <label htmlFor="typed" className="text-base font-semibold">
              Type your answer
            </label>
            <textarea id="typed" rows={3} value={typedText} onChange={(e) => setTypedText(e.target.value)} className="rounded-xl border border-line bg-card p-3 text-lg" />
            <PrimaryButton type="submit" disabled={!typedText.trim()}>
              Continue
            </PrimaryButton>
          </form>
        ) : (
          <div className="mt-auto flex flex-col items-center gap-4 pb-6">
            {busy ? (
              <Thinking text={busy} />
            ) : inFollowup && phase.speaking ? (
              <Thinking text="Speaking…" />
            ) : recording ? (
              <RecordingIndicator elapsedMs={rec.elapsedMs} />
            ) : null}
            <MicButton
              recording={recording}
              busy={Boolean(busy) || rec.state === "starting" || rec.state === "stopping"}
              disabled={inFollowup && phase.speaking}
              onClick={() => toggleMic(hint, then)}
              label={recording ? "Tap when you're done" : "Tap to answer"}
            />
          </div>
        )}
        <div className="flex justify-center">
          <SecondaryButton onClick={() => setTyped((t) => !t)} className="border-none bg-transparent text-brand underline">
            {typed ? "Use my voice instead" : "Type instead"}
          </SecondaryButton>
        </div>
      </div>
    </Shell>
  );
}

function Field({ label, children, htmlFor }: { label: string; children: React.ReactNode; htmlFor: string }) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={htmlFor} className="text-sm font-semibold uppercase tracking-wide text-muted">
        {label}
      </label>
      {children}
    </div>
  );
}

const inputCls = "min-h-12 rounded-xl border border-line bg-card px-3 text-lg";

function SummaryCard({
  cfg,
  setCfg,
  dreadText,
  setDreadText,
}: {
  cfg: SessionConfig;
  setCfg: (f: (c: SessionConfig) => SessionConfig) => void;
  dreadText: string;
  setDreadText: (s: string) => void;
}) {
  const set = <K extends keyof SessionConfig>(k: K, v: SessionConfig[K]) => setCfg((c) => ({ ...c, [k]: v }));
  return (
    <Card className="flex flex-col gap-4" >
      <p className="text-base text-muted">Fix anything we got wrong. You can change these any time.</p>
      <Field label="Role" htmlFor="role">
        <input id="role" className={inputCls} value={cfg.role} onChange={(e) => set("role", e.target.value)} placeholder="e.g. Product Analyst" />
      </Field>
      <Field label="Company" htmlFor="company">
        <input id="company" className={inputCls} value={cfg.company} onChange={(e) => set("company", e.target.value)} placeholder="e.g. a fintech" />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Round" htmlFor="round">
          <select id="round" className={inputCls} value={cfg.round} onChange={(e) => set("round", e.target.value as Round)}>
            {ROUNDS.map((r) => (
              <option key={r} value={r}>
                {ROUND_LABEL[r]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Date" htmlFor="date">
          <input id="date" type="date" className={inputCls} value={cfg.interviewDate ?? ""} onChange={(e) => set("interviewDate", e.target.value || null)} />
        </Field>
      </div>
      <Field label="Your background" htmlFor="bg">
        <textarea id="bg" rows={2} className={`${inputCls} py-2`} value={cfg.background} onChange={(e) => set("background", e.target.value)} />
      </Field>
      <label className="flex min-h-12 items-center gap-3 text-lg">
        <input type="checkbox" className="h-6 w-6" checked={cfg.hasGap} onChange={(e) => set("hasGap", e.target.checked)} />
        I have a career gap
      </label>
      {cfg.hasGap && (
        <Field label="About the gap" htmlFor="gap">
          <input id="gap" className={inputCls} value={cfg.gapDetails} onChange={(e) => set("gapDetails", e.target.value)} />
        </Field>
      )}
      <Field label="Questions you dread (one per line)" htmlFor="dreads">
        <textarea id="dreads" rows={2} className={`${inputCls} py-2`} value={dreadText} onChange={(e) => setDreadText(e.target.value)} />
      </Field>
      <details className="text-base">
        <summary className="min-h-10 cursor-pointer font-semibold text-brand">Timing settings</summary>
        <div className="mt-3 grid grid-cols-2 gap-3">
          <Field label="Stop me after (s)" htmlFor="limit">
            <input id="limit" type="number" min={10} max={300} className={inputCls} value={cfg.answerLimitS} onChange={(e) => set("answerLimitS", Number(e.target.value) || 90)} />
          </Field>
          <Field label="Long pause (s)" htmlFor="pause">
            <input id="pause" type="number" min={1} max={15} step={0.5} className={inputCls} value={cfg.pauseThresholdS} onChange={(e) => set("pauseThresholdS", Number(e.target.value) || 3)} />
          </Field>
        </div>
      </details>
    </Card>
  );
}
