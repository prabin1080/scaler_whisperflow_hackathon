"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { getMic, MicError, stopStream } from "./mic";
import { Recorder, type Recording } from "./recorder";

export type RecState = "idle" | "starting" | "recording" | "stopping";

/**
 * Tap-to-start / tap-to-stop recorder. No voice-activity detection: long
 * pauses are data, not the end of a turn. Optional hard limit triggers
 * `onLimit` (used for the polite interviewer interrupt).
 */
export function useRecorder(opts: { limitMs?: number; onLimit?: (rec: Recording) => void } = {}) {
  const [state, setState] = useState<RecState>("idle");
  const [elapsedMs, setElapsed] = useState(0);
  const [micError, setMicError] = useState<MicError | null>(null);
  const recRef = useRef<Recorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const wakeRef = useRef<WakeLockSentinel | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const optsRef = useRef(opts);
  useLayoutEffect(() => {
    optsRef.current = opts;
  });
  const stopRef = useRef<() => Promise<Recording | null>>(async () => null);

  const cleanup = useCallback(() => {
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
    stopStream(streamRef.current);
    streamRef.current = null;
    wakeRef.current?.release().catch(() => undefined);
    wakeRef.current = null;
    if (typeof document !== "undefined") document.title = document.title.replace(/^● Recording – /, "");
  }, []);

  const stop = useCallback(async (): Promise<Recording | null> => {
    const rec = recRef.current;
    if (!rec || rec.state === "inactive") return null;
    setState("stopping");
    try {
      return await rec.stop();
    } finally {
      recRef.current = null;
      cleanup();
      setState("idle");
    }
  }, [cleanup]);
  useLayoutEffect(() => {
    stopRef.current = stop;
  }, [stop]);

  const start = useCallback(async (): Promise<boolean> => {
    if (recRef.current) return false;
    setMicError(null);
    setState("starting");
    try {
      const stream = await getMic();
      streamRef.current = stream;
      const rec = new Recorder();
      await rec.start(stream);
      recRef.current = rec;
      setElapsed(0);
      setState("recording");
      document.title = `● Recording – ${document.title}`;
      try {
        wakeRef.current = (await navigator.wakeLock?.request("screen")) ?? null;
      } catch {
        /* wake lock is best-effort */
      }
      timerRef.current = setInterval(async () => {
        const ms = rec.elapsedMs();
        setElapsed(ms);
        const limit = optsRef.current.limitMs;
        if (limit && ms >= limit && recRef.current === rec) {
          const out = await stopRef.current();
          if (out) optsRef.current.onLimit?.(out);
        }
      }, 200);
      return true;
    } catch (e) {
      cleanup();
      recRef.current = null;
      setState("idle");
      setMicError(e instanceof MicError ? e : new MicError("UNSUPPORTED", String(e)));
      return false;
    }
  }, [cleanup]);

  // Warn before leaving mid-recording; release everything on unmount.
  useEffect(() => {
    const before = (e: BeforeUnloadEvent) => {
      if (recRef.current) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", before);
    return () => {
      window.removeEventListener("beforeunload", before);
      recRef.current?.cancel();
      recRef.current = null;
      cleanup();
    };
  }, [cleanup]);

  return { state, elapsedMs, micError, start, stop, clearError: () => setMicError(null) };
}
