// One shared <audio> element for the interviewer voice and playback, unlocked
// on the first tap so Android Chrome allows later autoplay.

let el: HTMLAudioElement | null = null;
let stopTimer: ReturnType<typeof setTimeout> | null = null;
let currentToken = 0;

function audio(): HTMLAudioElement {
  if (!el) {
    el = new Audio();
    el.preload = "auto";
  }
  return el;
}

const SILENT =
  "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";

/** Call inside a user gesture (tap) before any programmatic playback. */
export function unlockAudio() {
  const a = audio();
  if (a.dataset.unlocked) return;
  a.src = SILENT;
  a.play()
    .then(() => {
      a.dataset.unlocked = "1";
    })
    .catch(() => undefined);
  if ("speechSynthesis" in window) {
    try {
      window.speechSynthesis.speak(new SpeechSynthesisUtterance(""));
    } catch {
      /* ignore */
    }
  }
}

// Resolves the in-flight segment promise when playback is stopped or replaced.
let settleSegment: (() => void) | null = null;

export function stopPlayback() {
  currentToken++;
  if (stopTimer) clearTimeout(stopTimer);
  stopTimer = null;
  const a = audio();
  a.pause();
  if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  if (settleSegment) {
    const s = settleSegment;
    settleSegment = null;
    segmentListener?.({ playing: false, positionMs: a.currentTime * 1000 });
    s();
  }
}

/** Plays a URL to the end. Resolves when finished (or rejects if it can't play). */
export function playUrl(url: string): Promise<void> {
  stopPlayback();
  const token = currentToken;
  const a = audio();
  return new Promise((resolve, reject) => {
    a.onended = () => token === currentToken && resolve();
    a.onerror = () => token === currentToken && reject(new Error("audio error"));
    a.src = url;
    a.currentTime = 0;
    a.play().catch(reject);
  });
}

/** Browser TTS fallback with an Indian-English voice when available. */
export function speak(text: string): Promise<void> {
  stopPlayback();
  return new Promise((resolve) => {
    if (!("speechSynthesis" in window)) return resolve();
    const u = new SpeechSynthesisUtterance(text);
    const voices = window.speechSynthesis.getVoices();
    u.voice = voices.find((v) => v.lang === "en-IN") ?? voices.find((v) => v.lang.startsWith("en")) ?? null;
    u.lang = u.voice?.lang ?? "en-IN";
    u.rate = 0.95;
    u.onend = () => resolve();
    u.onerror = () => resolve();
    window.speechSynthesis.speak(u);
    // some Android builds never fire onend
    setTimeout(resolve, 1500 + text.length * 90);
  });
}

/** Interviewer line: provider audio if we have it, else browser TTS. */
export async function sayLine(text: string, url: string | null | undefined): Promise<"audio" | "browser"> {
  if (url) {
    try {
      await playUrl(url);
      return "audio";
    } catch {
      /* fall through */
    }
  }
  await speak(text);
  return "browser";
}

async function ensureSeekable(a: HTMLAudioElement) {
  if (a.readyState < 1) await new Promise((r) => a.addEventListener("loadedmetadata", r, { once: true }));
  if (!Number.isFinite(a.duration)) {
    // Recordings without a duration header: force Chrome to compute it.
    await new Promise<void>((resolve) => {
      const done = () => {
        a.removeEventListener("durationchange", done);
        resolve();
      };
      a.addEventListener("durationchange", done);
      a.currentTime = 1e101;
      setTimeout(done, 1500);
    });
  }
}

export type SegmentListener = (state: { playing: boolean; positionMs: number }) => void;
let segmentListener: SegmentListener | null = null;
export function onPlayback(fn: SegmentListener | null) {
  segmentListener = fn;
}

/**
 * Plays [startMs, endMs] of a recording ("tap a quote to hear that moment").
 * Resolves true when it played to the end, false if it was stopped or replaced.
 */
export async function playSegment(url: string, startMs: number, endMs?: number, padMs = 300): Promise<boolean> {
  stopPlayback();
  const token = currentToken;
  const a = audio();
  if (a.src !== url && !a.src.endsWith(url)) a.src = url;
  await ensureSeekable(a);
  if (token !== currentToken) return false;
  a.currentTime = Math.max(0, (startMs - padMs) / 1000);
  const stopAt = endMs !== undefined ? endMs + padMs : Infinity;
  let completed = false;
  const done = new Promise<void>((resolve) => {
    settleSegment = resolve;
    a.onended = () => {
      completed = true;
      resolve();
    };
  });
  const tick = () => {
    if (token !== currentToken) return;
    const pos = a.currentTime * 1000;
    segmentListener?.({ playing: !a.paused, positionMs: pos });
    if (pos >= stopAt) {
      a.pause();
      completed = true;
      settleSegment?.();
      return;
    }
    if (!a.ended) requestAnimationFrame(tick);
  };
  try {
    await a.play();
  } catch {
    settleSegment = null;
    return false;
  }
  requestAnimationFrame(tick);
  await done;
  if (token === currentToken) {
    settleSegment = null;
    segmentListener?.({ playing: false, positionMs: a.currentTime * 1000 });
  }
  return completed;
}

/** Current element, for tests and progress display. */
export function playerElement(): HTMLAudioElement | null {
  return el;
}

if (typeof window !== "undefined") {
  (window as unknown as { __rewindPlayer: () => HTMLAudioElement | null }).__rewindPlayer = playerElement;
}
