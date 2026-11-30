// Live-call capture on desktop Chrome/Edge: the meeting tab's audio (the
// interviewer) and the microphone (the candidate) are recorded as two
// separate files, with their start times so the server can line them up.

import { getMic, stopStream } from "./mic";
import { Recorder, type Recording } from "./recorder";

export type TabErrorCode = "TAB_NO_AUDIO" | "TAB_CANCELLED" | "TAB_UNSUPPORTED";

export class TabCaptureError extends Error {
  constructor(public code: TabErrorCode, message: string) {
    super(message);
  }
}

export const TAB_HELP: Record<TabErrorCode, { title: string; body: string }> = {
  TAB_NO_AUDIO: {
    title: "No tab audio was shared",
    body: "Rewind needs the meeting tab’s sound to hear the interviewer. In the share dialog choose the “Chrome Tab” option, pick your meeting tab, and make sure “Also share tab audio” is switched on. Sharing a window or the entire screen doesn’t include tab audio.",
  },
  TAB_CANCELLED: {
    title: "Sharing was cancelled",
    body: "No problem. Click Start again and choose your meeting tab when you’re ready.",
  },
  TAB_UNSUPPORTED: {
    title: "Live recording needs desktop Chrome or Edge",
    body: "Capturing a meeting tab only works in Chrome or Edge on a laptop or desktop. On this device, talk the interview through instead.",
  },
};

/** Desktop Chromium only; mobile browsers can't share tab audio. */
export function tabCaptureSupported(): boolean {
  if (typeof navigator === "undefined") return false;
  const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
  const chromium = /Chrome|Chromium|Edg\//.test(navigator.userAgent);
  return !mobile && chromium && typeof navigator.mediaDevices?.getDisplayMedia === "function";
}

export type LiveResult = {
  interviewer: Recording;
  candidate: Recording;
  /** start offset of each track relative to the earlier one (ms) */
  offsets: { interviewer: number; candidate: number };
};

export class LiveCapture {
  private display: MediaStream | null = null;
  private mic: MediaStream | null = null;
  private tabRec = new Recorder();
  private micRec = new Recorder();
  private ctx: AudioContext | null = null;
  private analysers: { tab?: AnalyserNode; mic?: AnalyserNode } = {};
  private ended = false;
  onEnded: (() => void) | null = null;

  /** Opens the share picker, then the mic. Throws TabCaptureError / MicError. */
  async start(): Promise<void> {
    if (!tabCaptureSupported()) throw new TabCaptureError("TAB_UNSUPPORTED", TAB_HELP.TAB_UNSUPPORTED.title);
    try {
      this.display = await navigator.mediaDevices.getDisplayMedia({
        video: { displaySurface: "browser" },
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, suppressLocalAudioPlayback: false },
        // Chrome-specific hints (ignored elsewhere)
        selfBrowserSurface: "exclude",
        systemAudio: "exclude",
        surfaceSwitching: "include",
        monitorTypeSurfaces: "exclude",
      } as DisplayMediaStreamOptions);
    } catch (e) {
      const name = (e as DOMException)?.name;
      if (name === "NotAllowedError" || name === "AbortError") throw new TabCaptureError("TAB_CANCELLED", TAB_HELP.TAB_CANCELLED.title);
      throw new TabCaptureError("TAB_UNSUPPORTED", String(e));
    }
    const audioTracks = this.display.getAudioTracks();
    if (audioTracks.length === 0) {
      stopStream(this.display);
      this.display = null;
      throw new TabCaptureError("TAB_NO_AUDIO", TAB_HELP.TAB_NO_AUDIO.title);
    }
    try {
      this.mic = await getMic();
    } catch (e) {
      stopStream(this.display);
      this.display = null;
      throw e;
    }
    // The video track must stay alive for tab audio to keep flowing; we just don't record it.
    const endAll = () => {
      if (this.ended) return;
      this.ended = true;
      this.onEnded?.();
    };
    this.display.getTracks().forEach((t) => t.addEventListener("ended", endAll));

    const tabAudio = new MediaStream(audioTracks);
    await Promise.all([this.tabRec.start(tabAudio, { bitsPerSecond: 32000 }), this.micRec.start(this.mic, { bitsPerSecond: 32000 })]);

    try {
      this.ctx = new AudioContext();
      const mk = (s: MediaStream) => {
        const a = this.ctx!.createAnalyser();
        a.fftSize = 512;
        this.ctx!.createMediaStreamSource(s).connect(a);
        return a;
      };
      this.analysers = { tab: mk(tabAudio), mic: mk(this.mic) };
    } catch {
      /* meters are optional */
    }
  }

  elapsedMs(): number {
    return Math.max(this.tabRec.elapsedMs(), this.micRec.elapsedMs());
  }

  /** 0..1 RMS levels for the two live meters. */
  levels(): { tab: number; mic: number } {
    const rms = (a?: AnalyserNode) => {
      if (!a) return 0;
      const buf = new Float32Array(a.fftSize);
      a.getFloatTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) sum += v * v;
      return Math.min(1, Math.sqrt(sum / buf.length) * 4);
    };
    return { tab: rms(this.analysers.tab), mic: rms(this.analysers.mic) };
  }

  async stop(): Promise<LiveResult> {
    const t0Tab = this.tabRec.startedAtPerf;
    const t0Mic = this.micRec.startedAtPerf;
    const [interviewer, candidate] = await Promise.all([this.tabRec.stop(), this.micRec.stop()]);
    this.release();
    const base = Math.min(t0Tab, t0Mic);
    return { interviewer, candidate, offsets: { interviewer: Math.round(t0Tab - base), candidate: Math.round(t0Mic - base) } };
  }

  cancel() {
    this.tabRec.cancel();
    this.micRec.cancel();
    this.release();
  }

  private release() {
    stopStream(this.display);
    stopStream(this.mic);
    this.display = null;
    this.mic = null;
    this.ctx?.close().catch(() => undefined);
    this.ctx = null;
  }
}
