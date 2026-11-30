// Server-side configuration. Never import from client components.

export const env = {
  sttProvider: process.env.STT_PROVIDER ?? "mock",
  ttsProvider: process.env.TTS_PROVIDER ?? "mock",
  llmProvider: process.env.LLM_PROVIDER ?? "mock",
  llmModel: process.env.LLM_MODEL || "claude-opus-5-5",
  elevenKey: process.env.ELEVENLABS_API_KEY ?? "",
  elevenVoiceId: process.env.ELEVENLABS_VOICE_ID ?? "",
  elevenSttModel: process.env.ELEVENLABS_STT_MODEL || "scribe_v2",
  elevenTtsModel: process.env.ELEVENLABS_TTS_MODEL || "eleven_flash_v2_5",
  sttLanguage: process.env.STT_LANGUAGE || "",
  storageProvider: process.env.STORAGE_PROVIDER ?? "local",
  supabaseUrl: process.env.SUPABASE_URL ?? "",
  supabaseKey: process.env.SUPABASE_SERVICE_ROLE_KEY ?? "",
  bucket: process.env.SUPABASE_BUCKET || "rewind-audio",
  demoPasscode: process.env.DEMO_PASSCODE ?? "",
  sessionSecret: process.env.SESSION_SECRET ?? "",
  maxUploadMb: Number(process.env.MAX_UPLOAD_MB || 50),
};

export const DEMO_USER_ID = "demo";

/** The seeded two-track live debrief (Demo data) linked from the home page. See scripts/seed.ts. */
export const DEMO_LIVE_SESSION_ID = "00000000-0000-4000-8000-000000000001";

/** Static interviewer lines, pre-synthesised once and cached. */
export const INTERRUPT_LINE = "Let me stop you there. In one line, what was the outcome?";
export const LIMIT_STOP_LINE = "Thanks, let's leave it there.";

export function providerSummary() {
  return {
    stt: env.sttProvider,
    tts: env.ttsProvider,
    llm: env.llmProvider === "anthropic" ? `anthropic:${env.llmModel}` : env.llmProvider,
    storage: env.storageProvider,
    mock: [env.sttProvider, env.ttsProvider, env.llmProvider].includes("mock"),
  };
}
