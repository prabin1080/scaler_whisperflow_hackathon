"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { api, ApiError } from "@/client/api";
import { MicError } from "@/client/mic";
import { uploadSigned } from "@/client/outbox";
import { stopPlayback, unlockAudio } from "@/client/player";
import type { Recording } from "@/client/recorder";
import { LiveCapture, TAB_HELP, TabCaptureError, tabCaptureSupported, type LiveResult } from "@/client/tabCapture";
import { useRecorder } from "@/client/useRecorder";
import { Card, ErrorBox, MicButton, MicHelp, PrimaryButton, RecordingIndicator, Shell, Thinking, useHealth } from "@/components/ui";
import type { DebriefMode } from "@/lib/types";

const SPEAK_LIMIT_MS = 5 * 60 * 1000;
const noSubscribe = () => () => undefined;

type Pending = { files: { role: "narration" | "interviewer" | "candidate" | "mixed"; blob: Blob; mime: string; durationMs?: number; offsetMs?: number }[] };

export default function NewDebriefPage() {
  const router = useRouter();
  const health = useHealth();
  const [mode, setMode] = useState<DebriefMode>("speak");
  // client-only capability check, false during server render
  const liveOk = useSyncExternalStore(noSubscribe, tabCaptureSupported, () => false);
  const [role, setRole] = useState("");
  const [company, setCompany] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ message: string; retry?: () => void } | null>(null);
  const sessionId = useRef<string | null>(null);
  const uploaded = useRef<Record<string, string>>({});

  useEffect(() => () => stopPlayback(), []);

  /** Creates the session (once), uploads each file (once), then starts the analysis. */
  async function submit(p: Pending) {
    setError(null);
    try {
      if (!sessionId.current) {
        setBusy("Starting your debrief…");
        const { id } = await api<{ id: string }>("/api/debrief", { method: "POST", json: { mode, role, company, consent } });
        sessionId.current = id;
      }
      const id = sessionId.current;
      const files = [];
      for (const [i, f] of p.files.entries()) {
        if (!uploaded.current[f.role]) {
          const mb = (f.blob.size / 1048576).toFixed(1);
          setBusy(p.files.length > 1 ? `Uploading recording ${i + 1} of ${p.files.length} (${mb} MB)…` : `Uploading (${mb} MB)…`);
          uploaded.current[f.role] = await uploadSigned(f.blob, f.mime, id, f.role);
        }
        files.push({ role: f.role, path: uploaded.current[f.role], mime: f.mime, durationMs: f.durationMs, offsetMs: f.offsetMs });
      }
      setBusy("Starting the analysis…");
      await api(`/api/debrief/${id}/analyze`, { method: "POST", json: { files } });
      router.push(`/debrief/${id}`);
    } catch (e) {
      const err = e instanceof ApiError ? e : null;
      setBusy(null);
      setError({ message: err?.message ?? "Something went wrong.", retry: err?.retryable === false ? undefined : () => submit(p) });
    }
  }

  const recordingSomething = busy !== null;

  return (
    <Shell back={{ href: "/", label: "Home" }} title="Debrief a real interview">
      <p className="-mt-2 mb-4 text-lg text-muted">Find where it slipped while it’s fresh, then practise those exact questions.</p>

      <fieldset className="mb-4 flex flex-col gap-2" disabled={recordingSomething}>
        <legend className="mb-2 text-sm font-bold uppercase tracking-wide text-muted">How do you want to debrief?</legend>
        <ModeOption id="speak" mode={mode} setMode={setMode} title="Talk it through" desc="Tell us what happened in about 2 minutes. Works on any phone." />
        <ModeOption
          id="live"
          mode={mode}
          setMode={setMode}
          title="Record a live call"
          desc={liveOk ? "Desktop Chrome or Edge: record the meeting tab and your mic." : "Needs desktop Chrome or Edge. Not available on this device."}
          disabled={!liveOk}
        />
        <ModeOption id="upload" mode={mode} setMode={setMode} title="Upload a recording" desc={`An audio or video file of the interview, up to ${health?.maxUploadMb ?? 50} MB.`} />
      </fieldset>

      <details className="mb-4 rounded-xl border border-line bg-card p-3">
        <summary className="min-h-10 cursor-pointer text-base font-semibold">Role and company (optional)</summary>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <input aria-label="Role" placeholder="Role" value={role} onChange={(e) => setRole(e.target.value)} className="min-h-12 rounded-xl border border-line px-3 text-lg" />
          <input aria-label="Company" placeholder="Company" value={company} onChange={(e) => setCompany(e.target.value)} className="min-h-12 rounded-xl border border-line px-3 text-lg" />
        </div>
      </details>

      {mode !== "speak" && <ConsentGate consent={consent} setConsent={setConsent} mode={mode} />}

      {error && (
        <div className="mb-4">
          <ErrorBox message={error.message} onRetry={error.retry} />
        </div>
      )}

      {mode === "speak" && <SpeakPanel busy={busy} onDone={(r) => submit({ files: [{ role: "narration", blob: r.blob, mime: r.mime, durationMs: Math.round(r.durationMs) }] })} />}
      {mode === "live" && (
        <LivePanel
          busy={busy}
          consent={consent}
          onFallback={() => setMode("speak")}
          onDone={(r: LiveResult) =>
            submit({
              files: [
                { role: "interviewer", blob: r.interviewer.blob, mime: r.interviewer.mime, durationMs: Math.round(r.interviewer.durationMs), offsetMs: r.offsets.interviewer },
                { role: "candidate", blob: r.candidate.blob, mime: r.candidate.mime, durationMs: Math.round(r.candidate.durationMs), offsetMs: r.offsets.candidate },
              ],
            })
          }
        />
      )}
      {mode === "upload" && (
        <UploadPanel
          busy={busy}
          consent={consent}
          maxMb={health?.maxUploadMb ?? 50}
          onDone={(file) => submit({ files: [{ role: "mixed", blob: file, mime: file.type || "audio/mpeg" }] })}
        />
      )}
    </Shell>
  );
}

function ModeOption({ id, mode, setMode, title, desc, disabled }: { id: DebriefMode; mode: DebriefMode; setMode: (m: DebriefMode) => void; title: string; desc: string; disabled?: boolean }) {
  const active = mode === id;
  return (
    <label
      className={`flex min-h-16 cursor-pointer items-start gap-3 rounded-xl border-2 p-3 ${active ? "border-brand bg-brand-soft" : "border-line bg-card"} ${disabled ? "cursor-not-allowed opacity-50" : ""}`}
    >
      <input type="radio" name="mode" value={id} checked={active} disabled={disabled} onChange={() => setMode(id)} className="mt-1 h-5 w-5 accent-brand" data-testid={`mode-${id}`} />
      <span>
        <span className="block text-lg font-bold">{title}</span>
        <span className="block text-base text-muted">{desc}</span>
      </span>
    </label>
  );
}

function ConsentGate({ consent, setConsent, mode }: { consent: boolean; setConsent: (b: boolean) => void; mode: DebriefMode }) {
  return (
    <Card className="mb-4 border-warn/40">
      <label className="flex cursor-pointer items-start gap-3 text-lg">
        <input type="checkbox" className="mt-1 h-6 w-6 shrink-0 accent-brand" checked={consent} onChange={(e) => setConsent(e.target.checked)} data-testid="consent" />
        <span>
          <span className="font-semibold">I told the interviewer {mode === "live" ? "I’m recording this call" : "the interview was being recorded"}, and they agreed.</span>
          <span className="mt-1 block text-base text-muted">
            Only record people who have agreed. After the debrief we delete the interviewer’s audio and keep only the short quotes used in your feedback.
          </span>
        </span>
      </label>
    </Card>
  );
}

// ------------------------------------------------------------------ speak
function SpeakPanel({ busy, onDone }: { busy: string | null; onDone: (r: Recording) => void }) {
  const rec = useRecorder({ limitMs: SPEAK_LIMIT_MS, onLimit: onDone });
  const recording = rec.state === "recording";
  return (
    <div className="flex flex-col gap-4">
      <Card>
        <p className="text-lg font-bold">How did it go? Walk me through it.</p>
        <ul className="mt-2 flex flex-col gap-1 text-base text-muted">
          <li>• What they asked, in order, as best you remember</li>
          <li>• What you said, especially the parts that felt off</li>
          <li>• How they reacted: silences, follow-ups, how it ended</li>
        </ul>
        <p className="mt-2 text-base text-muted">About 2 minutes is plenty. Hinglish is fine.</p>
      </Card>
      {rec.micError && <MicHelp error={rec.micError} onRetry={() => rec.start()} />}
      <div className="flex flex-col items-center gap-4 pb-4 pt-4">
        {busy && <Thinking text={busy} />}
        {recording && <RecordingIndicator elapsedMs={rec.elapsedMs} limitMs={SPEAK_LIMIT_MS} />}
        <MicButton
          recording={recording}
          busy={Boolean(busy) || rec.state === "starting" || rec.state === "stopping"}
          onClick={async () => {
            unlockAudio();
            if (recording) {
              const r = await rec.stop();
              if (r) onDone(r);
            } else await rec.start();
          }}
          label={recording ? "Tap when you’re done" : "Tap to start talking"}
        />
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ live
function LivePanel({ busy, consent, onDone, onFallback }: { busy: string | null; consent: boolean; onDone: (r: LiveResult) => void; onFallback: () => void }) {
  const cap = useRef<LiveCapture | null>(null);
  const [state, setState] = useState<"idle" | "starting" | "recording" | "stopping">("idle");
  const [elapsed, setElapsed] = useState(0);
  const [levels, setLevels] = useState({ tab: 0, mic: 0 });
  const [tabErr, setTabErr] = useState<TabCaptureError | null>(null);
  const [micErr, setMicErr] = useState<MicError | null>(null);

  useEffect(() => {
    if (state !== "recording") return;
    let raf = 0;
    let last = 0;
    const loop = (t: number) => {
      if (t - last > 100 && cap.current) {
        last = t;
        setLevels(cap.current.levels());
        setElapsed(cap.current.elapsedMs());
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("beforeunload", warn);
    };
  }, [state]);

  useEffect(() => () => cap.current?.cancel(), []);

  async function stop() {
    if (!cap.current || state !== "recording") return;
    setState("stopping");
    const r = await cap.current.stop();
    cap.current = null;
    setState("idle");
    onDone(r);
  }

  async function start() {
    setTabErr(null);
    setMicErr(null);
    setState("starting");
    const c = new LiveCapture();
    c.onEnded = () => void stop();
    try {
      await c.start();
      cap.current = c;
      setState("recording");
    } catch (e) {
      setState("idle");
      if (e instanceof TabCaptureError) setTabErr(e);
      else if (e instanceof MicError) setMicErr(e);
      else setTabErr(new TabCaptureError("TAB_UNSUPPORTED", String(e)));
    }
  }
  // "Stop sharing" in Chrome's bar ends the capture; keep the handler pointing at the latest stop()
  useEffect(() => {
    if (cap.current) cap.current.onEnded = () => void stop();
  });

  const recording = state === "recording";
  return (
    <div className="flex flex-col gap-4">
      {!recording && (
        <Card>
          <p className="text-lg font-bold">Before you start</p>
          <ol className="mt-2 flex list-decimal flex-col gap-1 pl-5 text-base">
            <li>Open your interview (Google Meet, Zoom or Teams in the browser) in another tab.</li>
            <li>Put on headphones so your mic only picks up you.</li>
            <li>
              Click Start, choose <b>Chrome Tab</b>, pick the meeting tab, and turn on <b>Also share tab audio</b>.
            </li>
            <li>Come back here and click Stop when the interview ends.</li>
          </ol>
        </Card>
      )}
      {tabErr && (
        <div role="alert" className="rounded-xl border border-bad/40 bg-bad-soft p-4" data-testid="tab-error">
          <p className="text-lg font-bold text-bad">{TAB_HELP[tabErr.code].title}</p>
          <p className="mt-1 text-base">{TAB_HELP[tabErr.code].body}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {tabErr.code !== "TAB_UNSUPPORTED" && (
              <button type="button" onClick={start} className="min-h-12 rounded-xl bg-brand px-4 text-base font-semibold text-white">
                Try again
              </button>
            )}
            <button type="button" onClick={onFallback} className="min-h-12 rounded-xl border border-line bg-card px-4 text-base font-semibold" data-testid="fallback-speak">
              Talk it through instead
            </button>
          </div>
        </div>
      )}
      {micErr && <MicHelp error={micErr} onRetry={start} />}
      {recording && (
        <Card className="flex flex-col gap-3" data-testid="live-meters">
          <Meter label="Interviewer (tab audio)" level={levels.tab} />
          <Meter label="You (microphone)" level={levels.mic} />
          <p className="text-sm text-muted">Both bars should move when each person speaks. If the interviewer bar stays flat, the tab audio isn’t being shared.</p>
        </Card>
      )}
      <div className="flex flex-col items-center gap-4 pb-4 pt-4">
        {busy && <Thinking text={busy} />}
        {recording && <RecordingIndicator elapsedMs={elapsed} />}
        <MicButton
          recording={recording}
          busy={Boolean(busy) || state === "starting" || state === "stopping"}
          disabled={!consent && !recording}
          onClick={() => (recording ? stop() : start())}
          label={recording ? "Stop and debrief" : consent ? "Start recording the call" : "Confirm consent above to start"}
        />
      </div>
    </div>
  );
}

function Meter({ label, level }: { label: string; level: number }) {
  return (
    <div>
      <div className="flex justify-between text-base font-semibold">
        <span>{label}</span>
      </div>
      <div className="mt-1 h-3 overflow-hidden rounded-full bg-line" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(level * 100)}>
        <div className="h-full rounded-full bg-good transition-[width] duration-100" style={{ width: `${Math.round(level * 100)}%` }} />
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ upload
function UploadPanel({ busy, consent, maxMb, onDone }: { busy: string | null; consent: boolean; maxMb: number; onDone: (f: File) => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-4">
      <label className="flex min-h-24 cursor-pointer flex-col items-center justify-center gap-1 rounded-2xl border-2 border-dashed border-line bg-card p-4 text-center">
        <span className="text-lg font-semibold text-brand">{file ? file.name : "Choose an audio or video file"}</span>
        <span className="text-base text-muted">{file ? `${(file.size / 1048576).toFixed(1)} MB` : `MP3, M4A, WAV, WebM or MP4 · up to ${maxMb} MB`}</span>
        <input
          type="file"
          accept="audio/*,video/*"
          className="sr-only"
          data-testid="upload-input"
          onChange={(e) => {
            const f = e.target.files?.[0] ?? null;
            setErr(null);
            if (f && f.size > maxMb * 1048576) {
              setErr(`That file is ${(f.size / 1048576).toFixed(0)} MB. The limit is ${maxMb} MB. Try an audio-only export or trim it.`);
              setFile(null);
              return;
            }
            if (f && f.type && !/^(audio|video)\//.test(f.type)) {
              setErr("That doesn't look like an audio or video file.");
              setFile(null);
              return;
            }
            setFile(f);
          }}
        />
      </label>
      {err && (
        <p role="alert" className="text-base text-bad">
          {err}
        </p>
      )}
      {busy && <Thinking text={busy} />}
      <PrimaryButton disabled={!file || !consent || Boolean(busy)} onClick={() => file && onDone(file)} data-testid="upload-submit">
        {consent ? "Upload and debrief" : "Confirm consent above to upload"}
      </PrimaryButton>
      <p className="text-sm text-muted">Tip: a 30-minute call exported as audio only (M4A or MP3) is usually 10–30 MB. Video files are much larger.</p>
    </div>
  );
}
