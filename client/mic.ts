// Microphone access with errors mapped to plain, actionable messages.

export type MicErrorCode = "MIC_DENIED" | "MIC_NOT_FOUND" | "MIC_BUSY" | "INSECURE_CONTEXT" | "UNSUPPORTED";

export class MicError extends Error {
  constructor(public code: MicErrorCode, message: string) {
    super(message);
  }
}

export const MIC_HELP: Record<MicErrorCode, { title: string; steps: string[] }> = {
  MIC_DENIED: {
    title: "Microphone is blocked",
    steps: [
      "On Android Chrome: tap the icon to the left of the address bar, then Permissions, then Microphone, then Allow.",
      "On desktop Chrome or Edge: click the icon to the left of the address bar and set Microphone to Allow.",
      "Then come back here and tap Try again.",
    ],
  },
  MIC_NOT_FOUND: {
    title: "No microphone found",
    steps: ["Plug in or enable a microphone (or a headset), then tap Try again."],
  },
  MIC_BUSY: {
    title: "Microphone is busy",
    steps: ["Another app (a call, voice recorder or another tab) is using the mic.", "Close it, then tap Try again."],
  },
  INSECURE_CONTEXT: {
    title: "Secure link needed",
    steps: ["The browser only allows the microphone on https links.", "Open Rewind using its https:// address."],
  },
  UNSUPPORTED: {
    title: "Recording isn't supported here",
    steps: ["Please use a recent version of Chrome or Edge."],
  },
};

export async function getMic(): Promise<MediaStream> {
  if (typeof window !== "undefined" && !window.isSecureContext) {
    throw new MicError("INSECURE_CONTEXT", MIC_HELP.INSECURE_CONTEXT.title);
  }
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
    throw new MicError("UNSUPPORTED", MIC_HELP.UNSUPPORTED.title);
  }
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
  } catch (e) {
    const name = (e as DOMException)?.name;
    if (name === "NotAllowedError" || name === "SecurityError") throw new MicError("MIC_DENIED", MIC_HELP.MIC_DENIED.title);
    if (name === "NotFoundError" || name === "OverconstrainedError") throw new MicError("MIC_NOT_FOUND", MIC_HELP.MIC_NOT_FOUND.title);
    if (name === "NotReadableError" || name === "AbortError") throw new MicError("MIC_BUSY", MIC_HELP.MIC_BUSY.title);
    throw new MicError("UNSUPPORTED", String(e));
  }
}

export function stopStream(stream: MediaStream | null | undefined) {
  stream?.getTracks().forEach((t) => t.stop());
}
