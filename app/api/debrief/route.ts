// Creates a debrief session. Recording or uploading a real interview requires
// confirmation that the interviewer was told and agreed.
import { z } from "zod";
import { DEMO_USER_ID } from "@/lib/config";
import { db, schema } from "@/lib/db/client";
import { AppError, route } from "@/lib/errors";
import { DEFAULT_CONFIG, ROUNDS } from "@/lib/types";

const Body = z.object({
  mode: z.enum(["speak", "live", "upload"]),
  role: z.string().max(120).optional().default(""),
  company: z.string().max(120).optional().default(""),
  round: z.enum(ROUNDS).optional(),
  consent: z.boolean().optional().default(false),
});

export const POST = route(async (req: Request) => {
  const b = Body.safeParse(await req.json().catch(() => null));
  if (!b.success) throw new AppError("BAD_REQUEST", { detail: b.error.message });
  const { mode, role, company, round, consent } = b.data;
  if (mode !== "speak" && !consent) throw new AppError("CONSENT_REQUIRED");
  const [s] = await db
    .insert(schema.sessions)
    .values({
      userId: DEMO_USER_ID,
      kind: "debrief",
      status: "recording",
      config: {
        ...DEFAULT_CONFIG,
        role,
        company,
        round: round ?? DEFAULT_CONFIG.round,
        debriefMode: mode,
        consentAt: mode === "speak" ? null : new Date().toISOString(),
      },
      result: { status: "waiting", files: [] },
    })
    .returning();
  return Response.json({ id: s.id });
});
