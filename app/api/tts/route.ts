import { AppError, route } from "@/lib/errors";
import { ttsUrl } from "@/lib/server/tts";

export const POST = route(async (req: Request) => {
  const { text } = (await req.json().catch(() => ({}))) as { text?: string };
  if (!text || text.length > 400) throw new AppError("BAD_REQUEST");
  return Response.json({ url: await ttsUrl(text) });
});
