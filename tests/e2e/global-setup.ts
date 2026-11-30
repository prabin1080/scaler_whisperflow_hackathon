import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { request, type FullConfig } from "@playwright/test";

/** A 4.5 s two-tone mono WAV used as the fake microphone in mock-mode runs. */
function makeToneFixture(path: string) {
  const rate = 48000;
  const samples = Math.round(rate * 4.5);
  const pcm = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++) {
    const t = i / rate;
    const f = t < 2 ? 220 : t < 2.5 ? 0 : 330;
    pcm.writeInt16LE(Math.round(f ? Math.sin(2 * Math.PI * f * t) * 8000 : 0), i * 2);
  }
  const h = Buffer.alloc(44);
  h.write("RIFF", 0);
  h.writeUInt32LE(36 + pcm.length, 4);
  h.write("WAVEfmt ", 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(pcm.length, 40);
  mkdirSync("tests/fixtures", { recursive: true });
  writeFileSync(path, Buffer.concat([h, pcm]));
}

export default async function globalSetup(config: FullConfig) {
  if (!existsSync("tests/fixtures/answer.wav")) makeToneFixture("tests/fixtures/answer.wav");
  const baseURL = config.projects[0].use.baseURL ?? "http://localhost:3000";
  const ctx = await request.newContext({ baseURL });
  const res = await ctx.post("/api/unlock", { data: { passcode: process.env.DEMO_PASSCODE ?? "rewind-demo" } });
  if (!res.ok()) throw new Error(`unlock failed: ${res.status()} ${await res.text()}`);
  await ctx.storageState({ path: "tests/e2e/.auth.json" });
  await ctx.dispose();
}
