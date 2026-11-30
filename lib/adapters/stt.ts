// Speech-to-text adapters. Swap with STT_PROVIDER. Keys stay server-side.

import { env } from "../config";
import { AppError } from "../errors";
import { synthWords } from "../analysis/synth";
import { DISFLUENCY_SOUNDS, normToken } from "../analysis/lexicons";
import type { Word } from "../types";

export type SttInput = {
  bytes?: Uint8Array;
  /** public/signed https URL — used for large files so they don't pass through the server */
  url?: string;
  mimeType: string;
  diarize?: boolean;
  numSpeakers?: number;
  /** context for the mock adapter only (e.g. the question intent) */
  hint?: string;
};

export type SttResult = {
  words: Word[];
  text: string;
  languageCode?: string;
  fillersPreserved: boolean;
  provider: string;
};

export interface SttAdapter {
  id: string;
  capabilities: { keepsFillers: boolean; diarization: boolean };
  transcribe(input: SttInput): Promise<SttResult>;
}

// ------------------------------------------------------------- ElevenLabs Scribe
type ScribeWord = { text: string; start?: number | null; end?: number | null; type?: string; speaker_id?: string | null };

class ElevenLabsStt implements SttAdapter {
  id = "elevenlabs";
  // Scribe keeps filler words unless no_verbatim=true, which we never set.
  capabilities = { keepsFillers: true, diarization: true };

  async transcribe(input: SttInput): Promise<SttResult> {
    if (!env.elevenKey) throw new AppError("CONFIG", { detail: "ELEVENLABS_API_KEY missing" });
    const form = new FormData();
    form.set("model_id", env.elevenSttModel);
    form.set("timestamps_granularity", "word");
    form.set("tag_audio_events", "true");
    form.set("no_verbatim", "false");
    form.set("diarize", input.diarize ? "true" : "false");
    if (input.diarize && input.numSpeakers) form.set("num_speakers", String(input.numSpeakers));
    if (env.sttLanguage) form.set("language_code", env.sttLanguage);
    if (input.bytes) {
      const ext = input.mimeType.includes("webm") ? "webm" : input.mimeType.includes("wav") ? "wav" : input.mimeType.includes("mp4") ? "mp4" : "audio";
      form.set("file", new Blob([input.bytes as BlobPart], { type: input.mimeType }), `audio.${ext}`);
    } else if (input.url) {
      form.set("source_url", input.url);
    } else {
      throw new AppError("BAD_REQUEST", { detail: "stt: no audio" });
    }

    let res: Response | null = null;
    let lastErr = "";
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        res = await fetch("https://api.elevenlabs.io/v1/speech-to-text", {
          method: "POST",
          headers: { "xi-api-key": env.elevenKey },
          body: form,
          signal: AbortSignal.timeout(240_000),
        });
        if (res.ok) break;
        lastErr = `${res.status} ${await res.text().catch(() => "")}`.slice(0, 500);
        if (res.status < 500 && res.status !== 429) break; // not retryable
      } catch (e) {
        lastErr = String(e);
      }
      await new Promise((r) => setTimeout(r, 800 * 2 ** attempt));
    }
    if (!res || !res.ok) {
      const status = res?.status ?? 0;
      throw new AppError(status === 401 ? "CONFIG" : "STT_FAILED", { detail: `elevenlabs stt: ${lastErr}` });
    }
    const json = (await res.json()) as { text?: string; language_code?: string; words?: ScribeWord[] };
    const words: Word[] = (json.words ?? [])
      .filter((w) => w.type !== "spacing" && w.text?.trim())
      .map((w) => ({
        text: w.text.trim(),
        startMs: Math.round((w.start ?? 0) * 1000),
        endMs: Math.round((w.end ?? w.start ?? 0) * 1000),
        type: w.type === "audio_event" ? ("event" as const) : ("word" as const),
        ...(w.speaker_id ? { speaker: w.speaker_id } : {}),
      }));
    return { words, text: json.text ?? words.map((w) => w.text).join(" "), languageCode: json.language_code, fillersPreserved: true, provider: `elevenlabs:${env.elevenSttModel}` };
  }
}

// ------------------------------------------------------------- Mock (tests/offline)
export const MOCK_TRANSCRIPTS: Record<string, string> = {
  setup: "Product Analyst interview at a fintech on Thursday, hiring manager round.",
  setup_background: "I have three years of experience as a data analyst at an edtech startup in Bangalore, mostly SQL and dashboards.",
  setup_gap: "Yes, I took eight months off last year to look after my father.",
  setup_dread: "Honestly the salary question, and why I am leaving my current job.",
  tmay:
    "So basically I am, um, a data analyst with three years of experience. Actually I started in edtech and, you know, we built a lot of dashboards for the sales team, and um we basically [pause 4] handled reporting for the whole company.",
  expected_ctc: "Um, I am flexible, basically as per company standards, whatever is fair for the role.",
  why_leaving: "So, um, the growth is not there, and my manager is, like, not very supportive, so I just want a change.",
  career_gap: "Sorry, actually I took a break for family reasons, and, um, I just did some online courses.",
  followup: "I personally built the churn dashboard in Tableau, and it cut weekly reporting time from six hours to one.",
  interrupt: "Outcome was that churn reporting went from weekly to daily.",
  retake: "I built the retention dashboard myself in two weeks. It cut churn by 12 percent in one quarter, and the sales team now uses it daily.",
  debrief:
    "They asked why I left my last job, and I said the growth was not there, then he went quiet [pause 2] for a bit. Then the hiring manager asked expected CTC and I said, um, as per company standards. Then they asked about a project and I talked about the dashboard but I did not give any numbers.",
  // live capture: two separate tracks on one timeline (candidate starts at 5.5 s)
  debrief_interviewer:
    "Thanks for joining. Why did you leave your last job? [pause 13] Okay. What is your expected CTC? [pause 10] And tell me about a project you are proud of.",
  debrief_candidate:
    "The growth was not there, so, um, I felt it was time for a change. [pause 9.5] Um, as per company standards. [pause 11.5] So basically we built a dashboard for the team and it went well.",
  // uploaded file, diarised: speakers alternate per sentence (speaker_0 asks)
  debrief_mixed:
    "Why did you leave your last job? The growth was not there, so, um, I felt it was time for a change. What is your expected CTC? Um, as per company standards. Tell me about a project you are proud of. So basically we built a dashboard for the team and it went well.",
  default:
    "So we basically worked on the dashboard [pause 4.5] and we, um, improved things for the team, like, it went well and everyone was happy with it.",
};

class MockStt implements SttAdapter {
  id = "mock";
  capabilities = { keepsFillers: process.env.MOCK_STT_DROPS_FILLERS !== "1", diarization: true };
  async transcribe(input: SttInput): Promise<SttResult> {
    await new Promise((r) => setTimeout(r, 150));
    const key = input.hint && MOCK_TRANSCRIPTS[input.hint] ? input.hint : "default";
    let words = synthWords(MOCK_TRANSCRIPTS[key], { startMs: key === "debrief_candidate" ? 5500 : 600 });
    if (input.diarize) {
      // alternate speakers per sentence so diarised uploads have two voices
      let spk = 0;
      words = words.map((w) => {
        const out = { ...w, speaker: `speaker_${spk}` };
        if (/[.?!]$/.test(w.text)) spk = 1 - spk;
        return out;
      });
    }
    const keeps = this.capabilities.keepsFillers;
    if (!keeps) words = words.filter((w) => !DISFLUENCY_SOUNDS.has(normToken(w.text)));
    return { words, text: words.map((w) => w.text).join(" "), languageCode: "en", fillersPreserved: keeps, provider: "mock" };
  }
}

let stt: SttAdapter | null = null;
export function sttAdapter(): SttAdapter {
  if (!stt) stt = env.sttProvider === "elevenlabs" ? new ElevenLabsStt() : new MockStt();
  return stt;
}
