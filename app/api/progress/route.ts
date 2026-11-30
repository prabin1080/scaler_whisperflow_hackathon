// Pattern memory across sessions, delivery trends and the session list.
import { route } from "@/lib/errors";
import { getProgress } from "@/lib/server/progress";

export const GET = route(async () => Response.json(await getProgress()));
