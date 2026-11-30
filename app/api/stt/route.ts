// Transcribes a short setup utterance. The audio is not stored.
import { sttAdapter } from "@/lib/adapters/stt";
import { spokenWords } from "@/lib/analysis/metrics";
import { AppError, route } from "@/lib/errors";

export const maxDuration = 60;

export const POST = route(async (req: Request) => {
  const form = await req.formData();
  const file = form.get("audio");
  const hint = String(form.get("hint") ?? "setup");
  if (!(file instanceof Blob) || file.size === 0) throw new AppError("BAD_REQUEST", { detail: "no audio" });
  if (file.size > 4 * 1024 * 1024) throw new AppError("FILE_TOO_LARGE");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const out = await sttAdapter().transcribe({ bytes, mimeType: file.type || "audio/webm", hint });
  if (spokenWords(out.words).length === 0) throw new AppError("STT_NO_SPEECH", { status: 422 });
  return Response.json({ text: out.text, provider: out.provider });
});
