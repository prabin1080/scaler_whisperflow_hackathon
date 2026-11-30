// MediaRecorder wrapper. Every 1 s chunk is written to IndexedDB as it
// arrives, so a crash, reload or dead network never loses an answer.

import fixWebmDuration from "fix-webm-duration";
import { del, get, set } from "idb-keyval";

export type Recording = { id: string; blob: Blob; mime: string; durationMs: number; startedAt: number };

export function pickMime(): string {
  const options = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];
  for (const m of options) if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(m)) return m;
  return "";
}

export function newId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

const chunkKey = (id: string) => `rec-chunks:${id}`;

export class Recorder {
  private mr: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private t0 = 0;
  private writing: Promise<unknown> = Promise.resolve();
  readonly id = newId();
  mime = "";

  /** performance.now() when recording actually started (for track alignment) */
  get startedAtPerf() {
    return this.t0;
  }

  elapsedMs(): number {
    return this.t0 ? performance.now() - this.t0 : 0;
  }

  async start(stream: MediaStream, opts: { bitsPerSecond?: number; timesliceMs?: number } = {}): Promise<void> {
    this.mime = pickMime();
    this.mr = new MediaRecorder(stream, {
      ...(this.mime ? { mimeType: this.mime } : {}),
      audioBitsPerSecond: opts.bitsPerSecond ?? 32000,
    });
    this.mime = this.mr.mimeType || this.mime || "audio/webm";
    this.mr.ondataavailable = (e) => {
      if (!e.data || e.data.size === 0) return;
      this.chunks.push(e.data);
      const snapshot = [...this.chunks];
      // persist progressively (best effort; IndexedDB may be unavailable in private mode)
      this.writing = this.writing.then(() => set(chunkKey(this.id), snapshot).catch(() => undefined));
    };
    await new Promise<void>((resolve, reject) => {
      this.mr!.onstart = () => {
        this.t0 = performance.now();
        resolve();
      };
      this.mr!.onerror = (e) => reject(e);
      this.mr!.start(opts.timesliceMs ?? 1000);
    });
  }

  get state() {
    return this.mr?.state ?? "inactive";
  }

  async stop(): Promise<Recording> {
    const mr = this.mr;
    if (!mr) throw new Error("not recording");
    const durationMs = this.elapsedMs();
    await new Promise<void>((resolve) => {
      mr.onstop = () => resolve();
      if (mr.state !== "inactive") mr.stop();
      else resolve();
    });
    await this.writing;
    let blob = new Blob(this.chunks, { type: this.mime });
    if (this.mime.includes("webm")) {
      // MediaRecorder webm has no duration header; add it so seeking works.
      try {
        blob = await fixWebmDuration(blob, Math.round(durationMs), { logger: false });
      } catch {
        /* keep original */
      }
    }
    await del(chunkKey(this.id)).catch(() => undefined);
    return { id: this.id, blob, mime: this.mime.split(";")[0] || "audio/webm", durationMs, startedAt: Date.now() - durationMs };
  }

  /** Abort without keeping the recording. */
  cancel() {
    try {
      if (this.mr && this.mr.state !== "inactive") this.mr.stop();
    } catch {
      /* ignore */
    }
    del(chunkKey(this.id)).catch(() => undefined);
  }
}

/** Recover chunks of a recording interrupted by a crash or reload. */
export async function recoverChunks(id: string): Promise<Blob[] | undefined> {
  return get<Blob[]>(chunkKey(id));
}
