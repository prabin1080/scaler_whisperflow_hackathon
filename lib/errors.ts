// Error codes shared by API routes and the UI. Messages are written for the
// user: plain, specific, and they say what to do next.

export const ERROR_MESSAGES = {
  MIC_DENIED: "Rewind can't use your microphone. Allow microphone access and try again.",
  MIC_NOT_FOUND: "No microphone was found on this device.",
  MIC_BUSY: "Your microphone is being used by another app (maybe a call). Close it and try again.",
  INSECURE_CONTEXT: "The microphone only works over a secure (https) link. Open Rewind using its https address.",
  NETWORK_OFFLINE: "You're offline. Your recording is saved on this device and will upload when you're back online.",
  UPLOAD_FAILED: "The upload didn't go through. Your recording is safe on this device — we'll keep retrying.",
  STT_FAILED: "We couldn't transcribe that recording just now. Your audio is saved; tap Retry.",
  STT_NO_SPEECH: "We couldn't hear any words in that recording. Check your mic isn't muted and try again.",
  LLM_FAILED: "The feedback engine didn't respond. Your answer is saved; tap Retry.",
  TTS_FAILED: "The interviewer voice isn't available right now, so we'll read the question on screen.",
  TAB_NO_AUDIO: "We didn't get any sound from that tab.",
  FILE_TOO_LARGE: "That file is too large.",
  BAD_FILE: "That file doesn't look like an audio or video recording.",
  NOT_FOUND: "We couldn't find that session. It may have been deleted.",
  BAD_REQUEST: "Something in that request was missing or invalid.",
  CONSENT_REQUIRED: "Please confirm the interviewer was told about the recording and agreed before recording or uploading.",
  UNAUTHORIZED: "Please enter the demo passcode first.",
  CONFIG: "The server isn't fully configured yet (missing API key or storage settings).",
  INTERNAL: "Something went wrong on our side. Please try again.",
} as const;

export type ErrorCode = keyof typeof ERROR_MESSAGES;

const RETRYABLE: Partial<Record<ErrorCode, boolean>> = {
  NETWORK_OFFLINE: true,
  UPLOAD_FAILED: true,
  STT_FAILED: true,
  LLM_FAILED: true,
  TTS_FAILED: true,
  INTERNAL: true,
};

export class AppError extends Error {
  code: ErrorCode;
  status: number;
  retryable: boolean;
  detail?: string;
  constructor(code: ErrorCode, opts: { status?: number; message?: string; detail?: string; retryable?: boolean } = {}) {
    super(opts.message ?? ERROR_MESSAGES[code]);
    this.code = code;
    this.status = opts.status ?? (code === "NOT_FOUND" ? 404 : code === "BAD_REQUEST" || code === "CONSENT_REQUIRED" || code === "FILE_TOO_LARGE" || code === "BAD_FILE" ? 400 : code === "UNAUTHORIZED" ? 401 : 500);
    this.retryable = opts.retryable ?? RETRYABLE[code] ?? false;
    this.detail = opts.detail;
  }
}

export function toApiError(e: unknown): { status: number; body: { error: { code: string; message: string; retryable: boolean } } } {
  if (e instanceof AppError) {
    return { status: e.status, body: { error: { code: e.code, message: e.message, retryable: e.retryable } } };
  }
  console.error("[rewind] unexpected error", e);
  return { status: 500, body: { error: { code: "INTERNAL", message: ERROR_MESSAGES.INTERNAL, retryable: true } } };
}

/** Wraps a route handler so every failure returns {error:{code,message,retryable}}. */
export function route<A extends unknown[]>(fn: (...args: A) => Promise<Response>) {
  return async (...args: A): Promise<Response> => {
    try {
      return await fn(...args);
    } catch (e) {
      if (e instanceof AppError && e.detail) console.error(`[rewind] ${e.code}: ${e.detail}`);
      const { status, body } = toApiError(e);
      return Response.json(body, { status });
    }
  };
}
