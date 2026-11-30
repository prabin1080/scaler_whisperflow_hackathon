// Durable upload queue. Recordings are written to IndexedDB before any network
// call and only removed once the server confirms. Retries use backoff and the
// browser's `online` event; the server dedupes on clientId.

import { del, get, set } from "idb-keyval";
import { ApiError, OFFLINE_MESSAGE } from "./api";

export type AnswerMeta = {
  sessionId: string;
  questionId?: string;
  parentQuestionId?: string;
  kind?: "interrupt";
  clientId: string;
  durationMs: number;
  interrupted: boolean;
  retake: boolean;
};

type Item =
  | { id: string; type: "answer"; sessionId: string; blob: Blob; mime: string; meta: AnswerMeta; createdAt: number }
  | { id: string; type: "signed"; sessionId: string; blob: Blob; mime: string; role: string; createdAt: number };

export type OutboxStatus = { online: boolean; pending: number; message: string | null };

const INDEX = "outbox:index";
const listeners = new Set<(s: OutboxStatus) => void>();
let status: OutboxStatus = { online: typeof navigator === "undefined" ? true : navigator.onLine, pending: 0, message: null };

function emit(patch: Partial<OutboxStatus>) {
  status = { ...status, ...patch };
  listeners.forEach((l) => l(status));
}

export function subscribeOutbox(fn: (s: OutboxStatus) => void): () => void {
  listeners.add(fn);
  fn(status);
  return () => listeners.delete(fn);
}

if (typeof window !== "undefined") {
  window.addEventListener("online", () => emit({ online: true }));
  window.addEventListener("offline", () => emit({ online: false, message: OFFLINE_MESSAGE }));
}

async function saveItem(item: Item) {
  try {
    await set(`outbox:${item.id}`, item);
    const idx = ((await get<string[]>(INDEX)) ?? []).filter((x) => x !== item.id);
    await set(INDEX, [...idx, item.id]);
  } catch {
    /* IndexedDB unavailable (private mode) — keep in memory only */
  }
  emit({ pending: status.pending + 1 });
}

async function dropItem(id: string) {
  try {
    await del(`outbox:${id}`);
    await set(INDEX, ((await get<string[]>(INDEX)) ?? []).filter((x) => x !== id));
  } catch {
    /* ignore */
  }
  emit({ pending: Math.max(0, status.pending - 1) });
}

export async function pendingItems(sessionId?: string): Promise<Item[]> {
  try {
    const ids = (await get<string[]>(INDEX)) ?? [];
    const items = (await Promise.all(ids.map((id) => get<Item>(`outbox:${id}`)))).filter((x): x is Item => Boolean(x));
    return sessionId ? items.filter((i) => i.sessionId === sessionId) : items;
  } catch {
    return [];
  }
}

function waitOnline(): Promise<void> {
  if (navigator.onLine) return Promise.resolve();
  return new Promise((resolve) => window.addEventListener("online", () => resolve(), { once: true }));
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Retries `send` until it succeeds or fails with a non-retryable error. */
async function withRetry<T>(send: () => Promise<T>, onRetry?: (e: ApiError, attempt: number) => void): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    await waitOnline();
    try {
      const out = await send();
      emit({ message: null });
      return out;
    } catch (e) {
      const err = e instanceof ApiError ? e : new ApiError("UPLOAD_FAILED", "The upload didn't go through. Your recording is safe on this device; we'll keep retrying.", true);
      if (!err.retryable) throw err;
      emit({ message: navigator.onLine ? "Upload interrupted. Your recording is saved on this device; retrying…" : OFFLINE_MESSAGE });
      onRetry?.(err, attempt);
      await sleep(Math.min(30000, 1000 * 2 ** Math.min(attempt, 5)));
    }
  }
}

async function postAnswer(item: Extract<Item, { type: "answer" }>) {
  const form = new FormData();
  form.set("audio", item.blob, `answer.${item.mime.includes("mp4") ? "m4a" : "webm"}`);
  form.set("meta", JSON.stringify(item.meta));
  let res: Response;
  try {
    res = await fetch("/api/attempts", { method: "POST", body: form });
  } catch {
    throw new ApiError("NETWORK_OFFLINE", OFFLINE_MESSAGE, true);
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const e = body?.error;
    throw new ApiError(e?.code ?? "UPLOAD_FAILED", e?.message ?? "The upload failed.", e?.retryable ?? res.status >= 500, res.status);
  }
  return body;
}

/** Queue an answer and resolve with the server's result (transcript, metrics, next step). */
export async function sendAnswer<T>(blob: Blob, mime: string, meta: AnswerMeta): Promise<T> {
  const item: Item = { id: meta.clientId, type: "answer", sessionId: meta.sessionId, blob, mime, meta, createdAt: Date.now() };
  await saveItem(item);
  try {
    const out = await withRetry(() => postAnswer(item));
    await dropItem(item.id);
    return out as T;
  } catch (e) {
    // non-retryable (e.g. no speech detected): drop so the user can re-record
    await dropItem(item.id);
    throw e;
  }
}

/** Resend answers left over from a previous visit (reload / crash / offline). */
export async function resumeAnswers<T>(sessionId: string, onResult: (meta: AnswerMeta, result: T) => void): Promise<void> {
  for (const item of await pendingItems(sessionId)) {
    if (item.type !== "answer") continue;
    try {
      const out = await withRetry(() => postAnswer(item));
      await dropItem(item.id);
      onResult(item.meta, out as T);
    } catch {
      await dropItem(item.id);
    }
  }
}

/** Upload a large file straight to storage via a signed URL; returns its storage path. */
export async function uploadSigned(blob: Blob, mime: string, sessionId: string, role: string, onProgress?: (msg: string) => void): Promise<string> {
  const item: Item = { id: `${sessionId}:${role}:${Date.now()}`, type: "signed", sessionId, blob, mime, role, createdAt: Date.now() };
  await saveItem(item);
  try {
    const path = await withRetry(async () => {
      onProgress?.("Uploading…");
      let sign: { path: string; upload: { url: string; method: string; headers: Record<string, string> } };
      try {
        const r = await fetch("/api/uploads/sign", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ sessionId, role, mime, size: blob.size }),
        });
        const body = await r.json().catch(() => null);
        if (!r.ok) throw new ApiError(body?.error?.code ?? "UPLOAD_FAILED", body?.error?.message ?? "Upload failed", body?.error?.retryable ?? r.status >= 500, r.status);
        sign = body;
      } catch (e) {
        if (e instanceof ApiError) throw e;
        throw new ApiError("NETWORK_OFFLINE", OFFLINE_MESSAGE, true);
      }
      let put: Response;
      try {
        put = await fetch(sign.upload.url, { method: sign.upload.method, headers: sign.upload.headers, body: blob });
      } catch {
        throw new ApiError("NETWORK_OFFLINE", OFFLINE_MESSAGE, true);
      }
      if (!put.ok) throw new ApiError("UPLOAD_FAILED", "The upload didn't go through; retrying…", put.status >= 500 || put.status === 408 || put.status === 429, put.status);
      return sign.path;
    });
    await dropItem(item.id);
    return path;
  } catch (e) {
    await dropItem(item.id);
    throw e;
  }
}
