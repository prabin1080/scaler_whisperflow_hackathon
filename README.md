# Rewind: a voice-first mock-interview coach

Rewind helps Indian job seekers stop failing the same round twice. They practise HR, hiring-manager and behavioural rounds **out loud**, get feedback where every point is backed by a quote and a timestamp, re-answer until it lands, debrief real interviews, and see the habits that keep recurring.

It is a mobile-first web app built for budget Android phones, patchy networks, and English-as-a-second-language or Hinglish speakers.

| Step | What it does |
|---|---|
| 1. Spoken setup | Say “Product Analyst interview at a fintech on Thursday, hiring manager round”. Rewind extracts role, company, round and date, then asks 3 spoken follow-ups (background, career gap, the question you dread). You confirm everything on an editable summary card. |
| 2. Mock interview | An AI interviewer asks 5 questions in an Indian-English voice. TMAY, “why are you leaving?”, the career gap (if any), your dreaded question and expected CTC are always included. You tap to start and tap to finish; there is no auto end-of-speech, because pauses are data. It asks one probing follow-up when an answer is vague, has no numbers, says “we” but never “I”, or dodges. At 90 s (configurable) it says: “Let me stop you there. In one line, what was the outcome?” |
| 3. Feedback report | Delivery metrics are computed in code from word timestamps: WPM, fillers (incl. *matlab*), pauses over 3 s, hedges, apologies, I vs we, and minimisers. Claude gives content feedback on relevance, structure, specificity, measurable impact and conciseness. Every item has an exact quote, a timestamp, why it matters and a fix. Tap a quote to hear that moment. |
| 4. Say it again | Re-answer the same question. Before and after play back to back, with deltas such as fillers 9 → 2, longest pause 7 s → 1 s, a number added, and issues fixed or still there. |
| 5. Debrief | Three ways to debrief a real interview: talk it through (default, ~2 min); record a live call on desktop Chrome/Edge (tab audio + mic as separate tracks); or upload a recording. Recording or uploading requires confirming the interviewer agreed. Output: likely failure points (hedged), three fixes, and “Practise this question now”. Interviewer audio is deleted afterwards and only the quoted excerpts are kept. |
| 6. Progress | Tags are counted across sessions: “In 4 of your last 5 sessions, you avoided giving a number when asked about salary.” Includes trends, evidence quotes, one-tap practice, and 4 seeded sessions labelled **Demo data**. |

---

## Run it locally (no keys needed)

Mock adapters, local Postgres and disk storage make the whole app run offline:

```bash
npm install
docker run -d --name rewind-pg -e POSTGRES_USER=rewind -e POSTGRES_PASSWORD=rewind -e POSTGRES_DB=rewind -p 54329:5432 postgres:17-alpine
cat > .env.local <<'ENV'
STT_PROVIDER=mock
TTS_PROVIDER=mock
LLM_PROVIDER=mock
STORAGE_PROVIDER=local
DATABASE_URL=postgres://rewind:rewind@localhost:54329/rewind
DEMO_PASSCODE=rewind-demo
SESSION_SECRET=dev-only-secret-change-me-0123456789abcdef
ENV
npm run db:migrate && npm run seed
npm run dev            # http://localhost:3000, passcode: rewind-demo
```

A yellow **Mock mode** banner appears whenever any provider is simulated.

## Run it for real

1. Copy `.env.example` to `.env.local` and fill it in. Keys stay server-side; nothing is exposed to the browser.
   - `ANTHROPIC_API_KEY`. All LLM work uses `claude-opus-5-5`, with effort set per task (low for turn decisions, medium for feedback, high for debriefs).
   - `ELEVENLABS_API_KEY` and `ELEVENLABS_VOICE_ID` (an Indian-English voice from your ElevenLabs library). STT is Scribe v2 in verbatim mode with word timestamps.
   - Supabase: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL` (Transaction pooler, port 6543) and `DATABASE_URL_DIRECT` (Session pooler, port 5432, used for migrations).
   - `DEMO_PASSCODE` and `SESSION_SECRET` (any long random string).
2. Set up the database, storage and seed data:
   ```bash
   npm run db:migrate && npm run setup:storage && npm run seed
   ```
3. Deploy to Vercel (`npx vercel`, then add the same env vars in the project settings). Every page and API sits behind the passcode, so the public URL can't burn API credit.

## Tests

```bash
npm test               # unit: metrics, lexicons (Hinglish), alignment, guards, deltas, patterns, merge, question plan
npm run test:e2e       # Playwright, Chromium with a fake microphone, desktop + Pixel 7 profiles (mock providers)
npm run fixtures && REAL=1 FAKE_AUDIO=tests/fixtures/answer-vague.wav npx playwright test real --project=desktop
```

The E2E suite covers:
- spoken setup, then a 5-question mock with a follow-up and the 90 s interrupt (shortened to 10 s for the test)
- the report: every item has a quote, a timestamp, why and a fix; tapping a quote seeks the audio; no accent, fluency or grammar remarks
- Say it again with deltas and before → after playback
- debriefs: Speak; Live (stubbed tab capture with two tracks, interviewer audio deleted, the real answer used as “before”); Live with no tab audio, falling back to Speak; Upload; consent enforced by the API
- progress: “In 4 of your last 5 sessions…”, Delete removes audio and transcripts, a network drop mid-upload, mic denied, and API errors

## How it works

```
Browser (Next.js client)                       Server (Next.js route handlers)
  MediaRecorder (webm/opus 32 kbps)               /api/attempts → store audio ‖ STT → metrics → turn decision
  1 s chunks → IndexedDB while recording              after(): content analysis per question thread
  Outbox: retry with backoff + "online" event     /api/debrief/[id]/analyze → STT per track → merge → Claude
  Tab capture: getDisplayMedia + mic (2 files)    Adapters: STT / LLM / TTS (swap via *_PROVIDER)
  One <audio>, unlocked on first tap              Supabase Postgres (Drizzle) + private Storage bucket
```

- **The code measures; the LLM judges content.** Fillers, pauses, hedges, pronouns, minimisers, numbers and WPM are counted from word timestamps (`lib/analysis/metrics.ts`). Claude returns structured JSON (zod schemas) for content only.
- **Quotes are verified.** The model gives only quote text. Code aligns it to the transcript (`lib/analysis/align.ts`), takes the timestamps from the words, and drops anything that can't be found.
- **Feedback guard.** `lib/analysis/guards.ts` drops any item that mentions accent, pronunciation, mother tongue, fluency, grammar or “your English”. Pace is flagged only when extreme and sustained, and the wording is about comprehension.
- **Adapters.** STT, LLM and TTS each sit behind an interface (`lib/adapters/*`) with a real and a mock implementation.
- **Data model.** `Session` → `Question` (main / follow-up / interrupt / debrief) → `Attempt` (audio, words, metrics) → `FeedbackItem` (quote, start/end ms, why, fix, tag). Storage paths are all under `sessions/{id}/`, so Delete removes audio and transcripts together.
- **Idempotent uploads.** Each recording's id is its `clientId`, so retries never create duplicates. A database claim stops two analyses of the same answer from running at once.

## What's real, what's mocked or seeded

**Real** (with keys set):
- speech-to-text (ElevenLabs Scribe v2, verbatim, word timestamps; Hindi/English code-switching left to auto-detect)
- the interviewer voice (ElevenLabs TTS, falling back to the browser's en-IN voice)
- question planning, follow-up decisions, content feedback and debrief analysis (Claude Opus 5.5)
- all delivery metrics, quote alignment, tags, deltas and pattern counting (deterministic code)
- recording, offline outbox, live tab capture, uploads to private storage, deletion

**Mocked** (only when a `*_PROVIDER=mock` is set, which shows a banner):
- canned transcripts keyed to the question type
- fixed LLM outputs
- silent TTS

The automated E2E tests run in this mode.

**Seeded:** 4 past sessions labelled **Demo data** (3 mock interviews, 1 spoken debrief), dated 1–4 weeks ago.
- They have no audio, and their word timings are synthetic.
- Their metrics, delivery feedback and tags are computed by the same code used for real answers.
- Content feedback items were written by hand.
- `salary_no_number` appears in 3 of the 4, so one real session that ducks the salary question produces “4 of your last 5”.

**Not built (out of scope):** native apps, meeting bots, phone/WhatsApp recording, payments, other languages, real auth (a single demo account behind a passcode).

## Known limitations

- **Filler counts depend on the STT keeping disfluencies.** Scribe in verbatim mode does. If a provider drops “um/uh”, the report says so and counts only word fillers. “Like” and “you know” are detected with a context heuristic, and Hinglish fillers are limited to the lexicon (*matlab, yaani, basically, actually*…).
- **Live capture is desktop Chrome/Edge only, and needs “Share tab audio”.** Mobile browsers can't capture another tab. Without headphones the mic also picks up the interviewer. The two tracks are aligned from recorder start times (~100 ms accuracy).
- **Uploads rely on diarisation, and the interviewer is inferred** as the person asking questions. There is no manual speaker switch: interviewer data is deleted right after analysis, so a wrong guess means re-uploading. Uploaded files are deleted entirely after analysis, because they contain the interviewer, so quotes from uploads have text but no audio.
- **Upload limits.** Files up to 50 MB (configurable), sent in one piece; a failed upload restarts from the beginning (no resumable/TUS).
- **Background analysis uses Next.js `after()`, not a job queue.** If a function is killed mid-analysis, the report page re-triggers it and stale claims expire after 3 minutes.
- **Unanalysed interviewer audio is purged lazily** (when the progress page loads, after 24 h), not by a scheduled job.
- **Single demo account.** iOS Safari is untested, and Wake Lock or autoplay may behave differently there.
- **No recovery screen after a crash.** A finished answer is always kept on the device until the server confirms it. But if the browser crashes or reloads *mid-answer*, the partial chunks sit in IndexedDB with no recovery screen; the user re-records that answer.
- **Pattern memory is per account, over the last 5 sessions.** Retakes and quick-practice sessions don't count towards patterns.
