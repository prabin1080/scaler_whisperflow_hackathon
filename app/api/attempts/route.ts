import { after } from "next/server";
import { z } from "zod";
import { AppError, route } from "@/lib/errors";
import { processAnswer } from "@/lib/server/answers";

export const maxDuration = 120;

const Meta = z.object({
  sessionId: z.string().uuid(),
  questionId: z.string().uuid().optional(),
  parentQuestionId: z.string().uuid().optional(),
  kind: z.literal("interrupt").optional(),
  clientId: z.string().min(8).max(100),
  durationMs: z.number().min(0).max(30 * 60 * 1000),
  interrupted: z.boolean().default(false),
  retake: z.boolean().default(false),
});

export const POST = route(async (req: Request) => {
  const form = await req.formData();
  const file = form.get("audio");
  const meta = Meta.safeParse(JSON.parse(String(form.get("meta") ?? "{}")));
  if (!meta.success) throw new AppError("BAD_REQUEST", { detail: meta.error.message });
  if (!(file instanceof Blob) || file.size === 0) throw new AppError("BAD_REQUEST", { detail: "no audio" });
  if (file.size > 4.4 * 1024 * 1024) throw new AppError("FILE_TOO_LARGE");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const { result, background } = await processAnswer(meta.data, bytes, file.type || "audio/webm");
  if (background) after(() => background().catch((e) => console.error("[rewind] background analysis", e)));
  return Response.json(result);
});
