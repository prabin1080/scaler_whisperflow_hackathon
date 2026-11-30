// Makes sure every answered question thread is analysed, then marks the
// session complete. Analysis runs after the response; the page polls.
import { after } from "next/server";
import { eq } from "drizzle-orm";
import { db, schema } from "@/lib/db/client";
import { route } from "@/lib/errors";
import { analyzeThread, pendingThreads } from "@/lib/server/analysis";

export const maxDuration = 300;

export const POST = route(async (_req: Request, ctx: RouteContext<"/api/sessions/[id]/report">) => {
  const { id } = await ctx.params;
  const pending = await pendingThreads(id);
  await db
    .update(schema.sessions)
    .set({ status: "complete", completedAt: new Date() })
    .where(eq(schema.sessions.id, id));
  after(async () => {
    await Promise.all(pending.map((q) => analyzeThread(q.id).catch((e) => console.error("[rewind] report analysis", e))));
  });
  return Response.json({ pending: pending.length });
});
