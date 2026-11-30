import { route } from "@/lib/errors";
import { deleteSession, getSessionDetail } from "@/lib/server/sessions";

export const GET = route(async (req: Request, ctx: RouteContext<"/api/sessions/[id]">) => {
  const { id } = await ctx.params;
  const tts = new URL(req.url).searchParams.get("tts") === "1";
  return Response.json(await getSessionDetail(id, { tts }));
});

export const DELETE = route(async (_req: Request, ctx: RouteContext<"/api/sessions/[id]">) => {
  const { id } = await ctx.params;
  await deleteSession(id);
  return Response.json({ ok: true });
});
