import { z } from "zod";
import { AppError, route } from "@/lib/errors";
import { createMockSession, listSessions } from "@/lib/server/sessions";
import { DEFAULT_CONFIG, ROUNDS } from "@/lib/types";

export const maxDuration = 120;

const ConfigSchema = z.object({
  role: z.string().max(200).default(""),
  company: z.string().max(200).default(""),
  round: z.enum(ROUNDS).default("hiring_manager"),
  interviewDate: z.string().nullable().default(null),
  background: z.string().max(2000).default(""),
  hasGap: z.boolean().default(false),
  gapDetails: z.string().max(1000).default(""),
  dreads: z.array(z.string().max(300)).max(5).default([]),
  answerLimitS: z.number().int().min(10).max(300).default(DEFAULT_CONFIG.answerLimitS),
  pauseThresholdS: z.number().min(1).max(15).default(DEFAULT_CONFIG.pauseThresholdS),
});

export const GET = route(async () => Response.json({ sessions: await listSessions() }));

export const POST = route(async (req: Request) => {
  const body = (await req.json().catch(() => null)) as { config?: unknown } | null;
  const parsed = ConfigSchema.safeParse(body?.config ?? {});
  if (!parsed.success) throw new AppError("BAD_REQUEST", { detail: parsed.error.message });
  const id = await createMockSession(parsed.data);
  return Response.json({ id });
});
