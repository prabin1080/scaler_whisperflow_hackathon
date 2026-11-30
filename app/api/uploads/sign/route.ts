// Signed upload URL so large debrief recordings go straight to storage
// (bypassing the serverless request-body limit).
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { env } from "@/lib/config";
import { db, schema } from "@/lib/db/client";
import { AppError, route } from "@/lib/errors";
import { REQUIRED_FILES } from "@/lib/server/debrief";
import { extFor, storage } from "@/lib/storage";

const Body = z.object({
  sessionId: z.string().uuid(),
  role: z.enum(["narration", "interviewer", "candidate", "mixed"]),
  mime: z.string().min(3).max(100),
  size: z.number().int().min(1),
});

export const POST = route(async (req: Request) => {
  const b = Body.safeParse(await req.json().catch(() => null));
  if (!b.success) throw new AppError("BAD_REQUEST", { detail: b.error.message });
  const { sessionId, role, mime, size } = b.data;
  if (size > env.maxUploadMb * 1024 * 1024) {
    throw new AppError("FILE_TOO_LARGE", { message: `That file is ${(size / 1048576).toFixed(0)} MB. The limit is ${env.maxUploadMb} MB — try an audio-only export or trim it.` });
  }
  if (!/^(audio|video)\//.test(mime)) throw new AppError("BAD_FILE");
  const s = await db.query.sessions.findFirst({ where: eq(schema.sessions.id, sessionId) });
  if (!s || s.kind !== "debrief") throw new AppError("NOT_FOUND");
  // Consent gate (feature 1, Must-have): a session only gets upload slots for the
  // tracks its mode needs, and recordings of the interviewer need stored consent.
  const mode = s.config.debriefMode ?? "speak";
  if (!REQUIRED_FILES[mode].includes(role)) throw new AppError("BAD_REQUEST", { message: `A ${mode} debrief can't take a ${role} recording.` });
  if (mode !== "speak" && !s.config.consentAt) throw new AppError("CONSENT_REQUIRED");
  const path = `sessions/${sessionId}/debrief/${role}-${randomUUID().slice(0, 8)}.${extFor(mime)}`;
  const upload = await storage().signedUploadUrl(path, mime);
  return Response.json({ path, upload });
});
