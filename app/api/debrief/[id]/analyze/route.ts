// Registers the uploaded debrief recordings and starts the analysis in the
// background. The debrief page polls the session for the result.
import { after } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/lib/db/client";
import { AppError, route } from "@/lib/errors";
import { REQUIRED_FILES, runDebrief, type DebriefFile, type DebriefResult } from "@/lib/server/debrief";

export const maxDuration = 300;

const Body = z.object({
  files: z
    .array(
      z.object({
        role: z.enum(["narration", "interviewer", "candidate", "mixed"]),
        path: z.string().min(5).max(300),
        mime: z.string().min(3).max(100),
        durationMs: z.number().int().min(0).max(4 * 3600 * 1000).optional(),
        offsetMs: z.number().min(0).max(3600 * 1000).optional(),
      }),
    )
    .max(4)
    .optional(),
});

export const POST = route(async (req: Request, ctx: RouteContext<"/api/debrief/[id]/analyze">) => {
  const { id } = await ctx.params;
  const b = Body.safeParse(await req.json().catch(() => ({})));
  if (!b.success) throw new AppError("BAD_REQUEST", { detail: b.error.message });
  const s = await db.query.sessions.findFirst({ where: eq(schema.sessions.id, id) });
  if (!s || s.kind !== "debrief") throw new AppError("NOT_FOUND");
  const mode = s.config.debriefMode ?? "speak";
  const prev = (s.result as DebriefResult | null) ?? { status: "waiting", files: [] };

  let files: DebriefFile[] = prev.files;
  if (b.data.files) {
    files = b.data.files;
    for (const f of files) {
      if (!f.path.startsWith(`sessions/${id}/debrief/`)) throw new AppError("BAD_REQUEST", { detail: "file outside session" });
      if (!REQUIRED_FILES[mode].includes(f.role)) throw new AppError("BAD_REQUEST", { message: `A ${mode} debrief can't take a ${f.role} recording.` });
    }
    if (mode !== "speak" && !s.config.consentAt) throw new AppError("CONSENT_REQUIRED");
    if (s.interviewerAudioDeletedAt) throw new AppError("BAD_REQUEST", { message: "This debrief's recording was already deleted." });
  }
  for (const r of REQUIRED_FILES[mode]) {
    if (!files.some((f) => f.role === r)) throw new AppError("BAD_REQUEST", { message: `Missing the ${r} recording.` });
  }
  const retry = !b.data.files;
  if (retry && s.interviewerAudioDeletedAt) throw new AppError("BAD_REQUEST", { message: "The recording was deleted after the debrief, so it can't be re-analysed." });

  await db
    .update(schema.sessions)
    .set({ result: { ...prev, files, status: "analyzing", error: undefined }, status: "analyzing" })
    .where(eq(schema.sessions.id, id));
  after(() => runDebrief(id, true));
  return Response.json({ status: "analyzing" });
});
