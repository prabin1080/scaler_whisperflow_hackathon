import { z } from "zod";
import { AppError, route } from "@/lib/errors";
import { extractInitial, extractProfile } from "@/lib/prompts/setup";

const Body = z.discriminatedUnion("stage", [
  z.object({ stage: z.literal("initial"), transcript: z.string().min(1).max(4000) }),
  z.object({
    stage: z.literal("profile"),
    background: z.string().max(4000),
    gap: z.string().max(4000),
    dread: z.string().max(4000),
  }),
]);

export const maxDuration = 60;

export const POST = route(async (req: Request) => {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) throw new AppError("BAD_REQUEST", { detail: parsed.error.message });
  const b = parsed.data;
  if (b.stage === "initial") return Response.json(await extractInitial(b.transcript));
  return Response.json(await extractProfile(b));
});
