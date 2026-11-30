"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { MIC_HELP, type MicError } from "@/client/mic";
import { subscribeOutbox, type OutboxStatus } from "@/client/outbox";
import { api } from "@/client/api";

export type Health = { stt: string; tts: string; llm: string; storage: string; mock: boolean; sttKeepsFillers: boolean; maxUploadMb: number };

let healthPromise: Promise<Health> | null = null;
export function useHealth(): Health | null {
  const [h, setH] = useState<Health | null>(null);
  useEffect(() => {
    healthPromise ??= api<Health>("/api/health");
    healthPromise.then(setH).catch(() => undefined);
  }, []);
  return h;
}

export function Shell({ title, back, children, wide }: { title?: string; back?: { href: string; label: string }; children: ReactNode; wide?: boolean }) {
  const health = useHealth();
  const [outbox, setOutbox] = useState<OutboxStatus | null>(null);
  useEffect(() => subscribeOutbox(setOutbox), []);
  return (
    <div className={`mx-auto flex min-h-dvh w-full ${wide ? "max-w-3xl" : "max-w-xl"} flex-col px-4 pb-16 pt-4`}>
      {health?.mock && (
        <div role="status" className="mb-3 rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn">
          {(() => {
            const parts = [health.stt === "mock" && "transcription", health.llm === "mock" && "feedback", health.tts === "mock" && "voice"].filter(Boolean);
            return `Mock mode: ${parts.join(", ")} ${parts.length === 1 ? "is" : "are"} simulated, not real.`;
          })()}
        </div>
      )}
      {outbox && (outbox.message || !outbox.online) && (
        <div role="status" aria-live="polite" className="mb-3 rounded-lg bg-brand-soft px-3 py-2 text-base text-brand">
          {outbox.message ?? "You're offline. Recordings are saved on this device and will upload when you're back online."}
        </div>
      )}
      <header className="mb-4 flex items-center gap-3">
        {back ? (
          <Link href={back.href} className="-ml-2 rounded-lg px-2 py-2 text-base font-medium text-brand" aria-label={`Back to ${back.label}`}>
            ← {back.label}
          </Link>
        ) : (
          <Link href="/" className="text-xl font-bold tracking-tight text-brand">
            Rewind
          </Link>
        )}
      </header>
      {title && <h1 className="mb-4 text-[1.6rem] font-bold leading-tight">{title}</h1>}
      <main className="flex flex-1 flex-col">{children}</main>
    </div>
  );
}

export function fmtClock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** The one large mic button on each recording screen. */
export function MicButton({
  recording,
  busy,
  disabled,
  onClick,
  label,
}: {
  recording: boolean;
  busy?: boolean;
  disabled?: boolean;
  onClick: () => void;
  label: string;
}) {
  return (
    <div className="flex flex-col items-center gap-3">
      <button
        type="button"
        onClick={onClick}
        disabled={disabled || busy}
        aria-pressed={recording}
        aria-label={label}
        data-testid="mic-button"
        className={`flex h-28 w-28 items-center justify-center rounded-full text-white shadow-lg transition-transform active:scale-95 disabled:opacity-40 ${
          recording ? "rec-pulse bg-rec" : "bg-brand"
        }`}
      >
        {recording ? (
          <span className="block h-9 w-9 rounded-md bg-white" aria-hidden />
        ) : busy ? (
          <Dots light />
        ) : (
          <svg width="44" height="44" viewBox="0 0 24 24" fill="none" aria-hidden>
            <rect x="9" y="3" width="6" height="12" rx="3" fill="currentColor" />
            <path d="M5 11a7 7 0 0 0 14 0M12 18v3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        )}
      </button>
      <span className="text-center text-base font-semibold">{label}</span>
    </div>
  );
}

export function RecordingIndicator({ elapsedMs, limitMs }: { elapsedMs: number; limitMs?: number }) {
  return (
    <div role="status" aria-live="polite" data-testid="recording-indicator" className="flex items-center justify-center gap-2 text-lg font-semibold text-rec">
      <span className="inline-block h-3.5 w-3.5 rounded-full bg-rec rec-pulse" aria-hidden />
      Recording {fmtClock(elapsedMs)}
      {limitMs ? <span className="sr-only">of {Math.round(limitMs / 1000)} seconds</span> : null}
    </div>
  );
}

export function Dots({ light }: { light?: boolean }) {
  return (
    <span className={`inline-flex gap-1 ${light ? "text-white" : "text-brand"}`} aria-hidden>
      <span className="thinking-dot text-2xl leading-none">●</span>
      <span className="thinking-dot text-2xl leading-none">●</span>
      <span className="thinking-dot text-2xl leading-none">●</span>
    </span>
  );
}

export function Thinking({ text }: { text: string }) {
  return (
    <div role="status" aria-live="polite" className="flex items-center justify-center gap-3 py-2 text-base text-muted">
      <Dots /> {text}
    </div>
  );
}

export function ErrorBox({ message, onRetry, retryLabel = "Retry" }: { message: string; onRetry?: () => void; retryLabel?: string }) {
  return (
    <div role="alert" className="rounded-xl border border-bad/30 bg-bad-soft p-4 text-base text-bad">
      <p>{message}</p>
      {onRetry && (
        <button type="button" onClick={onRetry} className="mt-3 min-h-12 rounded-lg bg-bad px-4 font-semibold text-white">
          {retryLabel}
        </button>
      )}
    </div>
  );
}

export function MicHelp({ error, onRetry }: { error: MicError; onRetry: () => void }) {
  const help = MIC_HELP[error.code];
  return (
    <div role="alert" data-testid="mic-help" className="rounded-xl border border-bad/30 bg-bad-soft p-4 text-bad">
      <p className="text-lg font-bold">{help.title}</p>
      <ol className="mt-2 list-decimal space-y-1 pl-5 text-base">
        {help.steps.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ol>
      <button type="button" onClick={onRetry} className="mt-3 min-h-12 rounded-lg bg-bad px-4 font-semibold text-white">
        Try again
      </button>
    </div>
  );
}

export function PrimaryButton(props: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const { className = "", ...rest } = props;
  return <button type="button" {...rest} className={`min-h-14 w-full rounded-xl bg-brand px-5 text-lg font-semibold text-white disabled:opacity-40 ${className}`} />;
}

export function SecondaryButton(props: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const { className = "", ...rest } = props;
  return <button type="button" {...rest} className={`min-h-12 rounded-xl border border-line bg-card px-4 text-base font-semibold text-ink disabled:opacity-40 ${className}`} />;
}

export function DemoBadge() {
  return <span className="rounded-full bg-warn-soft px-2 py-0.5 text-xs font-bold uppercase tracking-wide text-warn">Demo data</span>;
}

export function Card({ children, className = "", ...rest }: { children: ReactNode; className?: string } & React.HTMLAttributes<HTMLElement>) {
  return (
    <section className={`rounded-2xl border border-line bg-card p-4 ${className}`} {...rest}>
      {children}
    </section>
  );
}
