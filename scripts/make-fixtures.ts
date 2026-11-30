// Generates spoken WAV fixtures with ElevenLabs TTS for real-provider E2E runs
// (Chromium plays them as the fake microphone). Needs ELEVENLABS_API_KEY.
//   npm run fixtures                      (uses .env.local; writes tests/fixtures/*.wav)
import { config } from "dotenv";
import { writeFileSync } from "node:fs";

config({ path: process.env.DOTENV_PATH ?? ".env.local", quiet: true });

const FIXTURES: Record<string, string> = {
  // vague, "we" not "I", fillers, a long pause, no numbers → should trigger a probe
  "answer-vague":
    "So basically, um, we worked on the sales dashboard, and, uh, we basically improved things for the team. ... ... Like, it went well and everyone was happy with it, you know.",
  // CTC dodge, Hinglish filler
  "answer-ctc-dodge": "Um, matlab, I am flexible. As per company standards, whatever is fair for the role.",
  // strong answer with numbers
  "answer-strong": "I rebuilt our churn reporting myself in two weeks. It cut reporting time from six hours to one, and churn fell by twelve percent in a quarter.",
  // spoken setup
  setup: "I have a Product Analyst interview at a fintech on Thursday. It's the hiring manager round.",
  // debrief narration
  debrief:
    "So they asked why I am leaving and I said the growth is not there. Then he asked my expected CTC and I said, um, as per company standards. After that he went quiet for a bit and then asked about a project, and I talked about the dashboard but didn't give any numbers.",
};

function wav(pcm: Buffer, sampleRate = 16000): Buffer {
  const h = Buffer.alloc(44);
  h.write("RIFF", 0);
  h.writeUInt32LE(36 + pcm.length, 4);
  h.write("WAVE", 8);
  h.write("fmt ", 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); // PCM
  h.writeUInt16LE(1, 22); // mono
  h.writeUInt32LE(sampleRate, 24);
  h.writeUInt32LE(sampleRate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

async function main() {
  const key = process.env.ELEVENLABS_API_KEY;
  const voice = process.env.FIXTURE_VOICE_ID || process.env.ELEVENLABS_VOICE_ID;
  if (!key || !voice) throw new Error("ELEVENLABS_API_KEY and ELEVENLABS_VOICE_ID (or FIXTURE_VOICE_ID) are required");
  for (const [name, text] of Object.entries(FIXTURES)) {
    const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voice}?output_format=pcm_16000`, {
      method: "POST",
      headers: { "xi-api-key": key, "content-type": "application/json" },
      body: JSON.stringify({ text, model_id: process.env.ELEVENLABS_TTS_MODEL || "eleven_flash_v2_5" }),
    });
    if (!res.ok) throw new Error(`${name}: ${res.status} ${await res.text()}`);
    const pcm = Buffer.from(await res.arrayBuffer());
    // 1.5 s of silence after each clip so a looping fake mic has a clear gap
    const out = wav(Buffer.concat([pcm, Buffer.alloc(16000 * 2 * 1.5)]));
    writeFileSync(`tests/fixtures/${name}.wav`, out);
    console.log(`tests/fixtures/${name}.wav  ${(pcm.length / 32000).toFixed(1)} s`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
