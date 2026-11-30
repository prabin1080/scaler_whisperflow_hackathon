import { cookies } from "next/headers";
import { GATE_COOKIE, makeGateToken } from "@/lib/auth";
import { env } from "@/lib/config";
import { AppError, route } from "@/lib/errors";

export const POST = route(async (req: Request) => {
  const { passcode } = (await req.json().catch(() => ({}))) as { passcode?: string };
  if (!env.demoPasscode || !env.sessionSecret) throw new AppError("CONFIG", { detail: "DEMO_PASSCODE / SESSION_SECRET not set" });
  if (!passcode || passcode.trim() !== env.demoPasscode) {
    throw new AppError("UNAUTHORIZED", { message: "That passcode didn't match. Check it and try again." });
  }
  (await cookies()).set(GATE_COOKIE, await makeGateToken(env.sessionSecret), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 30 * 86400,
  });
  return Response.json({ ok: true });
});
