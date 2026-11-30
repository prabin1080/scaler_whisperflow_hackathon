// Retry button: re-run analysis for an attempt (and its thread).
import { eq } from "drizzle-orm";
import { db, schema } from "@/lib/db/client";
import { AppError, route } from "@/lib/errors";
import { analyzeRetake, analyzeThread } from "@/lib/server/analysis";

export const maxDuration = 300;

export const POST = route(async (_req: Request, ctx: RouteContext<"/api/attempts/[id]/analyze">) => {
  const { id } = await ctx.params;
  const a = await db.query.attempts.findFirst({ where: eq(schema.attempts.id, id) });
  if (!a) throw new AppError("NOT_FOUND");
  const q = await db.query.questions.findFirst({ where: eq(schema.questions.id, a.questionId) });
  if (!q) throw new AppError("NOT_FOUND");
  if (a.attemptNo > 1 || q.kind === "debrief") await analyzeRetake(a.id, true);
  else await analyzeThread(q.parentQuestionId ?? q.id, true);
  return Response.json({ ok: true });
});
