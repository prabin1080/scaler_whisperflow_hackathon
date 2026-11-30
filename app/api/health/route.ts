import { sttAdapter } from "@/lib/adapters/stt";
import { env, providerSummary } from "@/lib/config";
import { route } from "@/lib/errors";

export const GET = route(async () => {
  return Response.json({
    ...providerSummary(),
    sttKeepsFillers: sttAdapter().capabilities.keepsFillers,
    maxUploadMb: env.maxUploadMb,
  });
});
