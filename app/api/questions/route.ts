// Creates a practice question ("Practise this question now" / pattern practise).
import { and, eq, max } from "drizzle-orm";
import { z } from "zod";
import { DEMO_USER_ID } from "@/lib/config";
import { db, schema } from "@/lib/db/client";
import { AppError, route } from "@/lib/errors";
import { fallbackQuestion } from "@/lib/prompts/questions";
import { DEFAULT_CONFIG, INTENTS } from "@/lib/types";

const Body = z.object({
  sessionId: z.string().uuid().optional(),
  text: z.string().min(3).max(400).optional(),
  intent: z.enum(INTENTS).nullable().optional(),
});

export const POST = route(async (req: Request) => {
  const b = Body.safeParse(await req.json().catch(() => null));
  if (!b.success) throw new AppError("BAD_REQUEST", { detail: b.error.message });
  let sessionId = b.data.sessionId;
  if (!sessionId) {
    // quick practice from a progress pattern: a small session of its own
    const [s] = await db
      .insert(schema.sessions)
      .values({ kind: "mock", status: "practice", userId: DEMO_USER_ID, config: { ...DEFAULT_CONFIG, role: "Quick practice" } })
      .returning();
    sessionId = s.id;
  }
  const s = await db.query.sessions.findFirst({ where: eq(schema.sessions.id, sessionId) });
  if (!s) throw new AppError("NOT_FOUND");
  const text = b.data.text ?? fallbackQuestion(b.data.intent ?? "role_specific", s.config.round, s.config.dreads);
  const existing = await db.query.questions.findFirst({
    where: and(eq(schema.questions.sessionId, sessionId), eq(schema.questions.text, text), eq(schema.questions.kind, "debrief")),
  });
  if (existing) return Response.json({ sessionId, questionId: existing.id });
  const [{ pos }] = await db.select({ pos: max(schema.questions.position) }).from(schema.questions).where(eq(schema.questions.sessionId, sessionId));
  const [q] = await db
    .insert(schema.questions)
    .values({ sessionId, position: (pos ?? 0) + 1, kind: "debrief", intent: b.data.intent ?? null, text })
    .returning();
  return Response.json({ sessionId, questionId: q.id });
});
