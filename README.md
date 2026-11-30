# Rewind: debrief your real interview

Indian job seekers rarely hear why an interview went wrong. Rewind turns a real interview into specific, quoted feedback by voice. Talk it through for about two minutes, or (with the interviewer's agreement) record a browser call as two separate tracks. Rewind shows where it likely slipped, with your exact words and timestamps, gives three fixes, and lets you practise those exact questions straight away, hearing before and after.

Built for Indian English and Hinglish as spoken, budget Android phones and patchy networks. Round 2 theme: livelihood.

## Quick start (Docker, no keys needed)

Prerequisite: Docker with the Compose v2 plugin (`docker compose version`).

```bash
git clone <this repo> rewind && cd rewind
docker compose up --build
```

Open **http://localhost:3000** (use `localhost`: the microphone and tab capture need a secure context) and enter the passcode **`rewind-demo`**.
- A yellow **Mock mode** banner shows that transcription, feedback and voice are simulated.
- **See a sample report** opens a seeded two-track interview labelled **Demo data**, so you can see a full report without making a call.
- **Debrief an interview** runs the real flow (with mock providers until you add keys).

Compose runs everything the app needs:

| Service | What it does |
|---|---|
| `db` | Postgres 17 (volume `pgdata`; published on `127.0.0.1:54330` only, for the tests) |
| `migrate` | One-shot: applies migrations, then recreates the 5 Demo data sessions (your own sessions are untouched) |
| `app` | The Next.js server (standalone build) on port 3000; audio is stored in the `audio` volume |
| `caddy` | Optional (`--profile https`): HTTPS reverse proxy for a public live link |

Stop with `docker compose down`. More commands are under [Useful commands](#useful-commands).

## Real providers

Copy `.env.example` to `.env` and set:

| Variable | Value | What it turns on |
|---|---|---|
| `STT_PROVIDER` | `elevenlabs` | Real transcription (Scribe v2, word timestamps). Needed for a real debrief. |
| `LLM_PROVIDER` | `anthropic` | Real failure points, fixes and questions (`claude-opus-5-5`). Needed for a real debrief. |
| `ANTHROPIC_API_KEY` | your key | |
| `ELEVENLABS_API_KEY` | your key | If it's a restricted key, it needs the **Speech to Text** permission (plus **Text to Speech** if you use the voice). |
| `TTS_PROVIDER` + `ELEVENLABS_VOICE_ID` | `elevenlabs` + a voice ID | Optional: the interviewer's voice, used only in the mock-interview preview. Leave `mock` otherwise. |

Then run `docker compose up -d` (this recreates the app with the new values; `restart` does not). Check with the health command below: it should show `"stt":"elevenlabs"` and `"llm":"anthropic:claude-opus-5-5"`. The banner stays on while any provider (for example the voice) is still mocked.

Keys are passed to the server at runtime only. They're never built into the image or sent to the browser. `.env` is git-ignored. Set spend limits with each provider: the app has no per-session cap.

## Useful commands

Run these from the repo folder.

| Task | Command |
|---|---|
| Start or rebuild after code changes | `docker compose up -d --build` |
| Apply `.env` changes | `docker compose up -d` |
| See what's running and healthy | `docker compose ps -a` |
| Follow the server log (do this during a real debrief) | `docker compose logs -f app` |
| See migration and seed output | `docker compose logs migrate` |
| Reset the Demo data (your own sessions are kept) | `docker compose run --rm migrate` |
| Open a database shell | `docker compose exec db psql -U rewind -d rewind` |
| Stop everything (data is kept) | `docker compose down` |
| Stop and **delete** the database and all recordings | `docker compose down -v` |
| Run unit tests, typecheck and lint | `docker compose run --rm --no-deps --build migrate sh -c "npm run typecheck && npm run lint && npm test"` |
| Free disk space taken by old images and build cache | `docker image prune -f && docker builder prune -f` |

Check which providers are live (they're behind the passcode, so log in first):

```bash
curl -s -c /tmp/rewind.cookie -H 'content-type: application/json' -d '{"passcode":"rewind-demo"}' http://localhost:3000/api/unlock
curl -s -b /tmp/rewind.cookie http://localhost:3000/api/health
```

Count sessions, for example to confirm a delete worked:

```bash
docker compose exec db psql -U rewind -d rewind -c "select kind, is_demo, count(*) from sessions group by 1, 2;"
```

## Live link (HTTPS)

On a VM with ports 80 and 443 open and a DNS name pointing at it:

```bash
cp .env.example .env    # set DOMAIN, SESSION_SECRET (openssl rand -hex 32), DEMO_PASSCODE, keys
docker compose --profile https up -d --build
```

Caddy gets a certificate for `DOMAIN` and proxies to the app. Every page and API call is behind the passcode, so the public URL can't spend API credit. Write the passcode into the submission.

The `Dockerfile` also works on its own on a container host with managed Postgres: build `--target runner` and set the same env vars, plus `DATABASE_URL`. Run the `tools` target once for migrations and the seed.

## Changing code

Everything runs through compose. After editing code, rebuild and restart:

```bash
docker compose up -d --build
```

This takes about 1–2 minutes. Your sessions and recordings are kept in the `pgdata` and `audio` volumes.

## Tests

**Unit tests, typecheck and lint** run inside compose, in the `migrate` image. It has the full source and dependencies; `--build` picks up your latest edits.

```bash
docker compose run --rm --no-deps --build migrate sh -c "npm run typecheck && npm run lint && npm test"
```

Unit tests cover metrics (including Hinglish fillers), quote alignment, the feedback guard, track merging, deltas and patterns.

**End to end (Playwright)** drives a real Chromium with a fake mic against the compose stack. The browser runs on the host, so this one step needs Node 24: run `npm ci && npx playwright install chromium` once.

The suite expects **mock** providers, and it **deletes every session that isn't Demo data** (`tests/e2e/progress.spec.ts:8`). So run it on a separate, throwaway compose stack, with its own ports, volumes and mock providers. Your main stack and its sessions aren't touched, and no API credit is spent.

```bash
export APP_PORT=3100 DB_PORT=54340 STT_PROVIDER=mock LLM_PROVIDER=mock TTS_PROVIDER=mock
docker compose -p rewind-e2e up -d --build

export BASE_URL=http://localhost:3100 DATABASE_URL=postgres://rewind:rewind@127.0.0.1:54340/rewind
npx playwright test --project=desktop      # run the two projects one after the other,
npx playwright test --project=android      # not in parallel (Pixel 7 profile)

docker compose -p rewind-e2e down -v       # remove the throwaway stack and its data
```

The E2E suite covers:
- the spoken debrief, then failure points, three fixes and Practise this question now;
- live capture with two tracks: the interviewer audio is deleted and the real answer is kept as "before";
- live capture without tab audio, falling back to talking it through;
- upload, which needs consent and is deleted after analysis;
- consent enforced by the API, including upload slots;
- delete-session, and Demo data being protected from deletion;
- a network drop during upload, mic denied, and API errors;
- the roadmap previews (mock interview, pattern memory).

## Round 2 scope

| # | Feature | Tier | Status |
|---|---|---|---|
| 1 | Consent gate: the user confirms the interviewer was told and agreed; enforced in the UI and API; no covert mode | Must-have | Implemented (E2E with mocks) |
| 2 | Desktop Chrome/Edge capture: tab audio (interviewer) and mic (candidate) as two separate files | Must-have | Planned: built; tested only with a simulated tab stream; real Meet call pending |
| 3 | Fallbacks: a spoken debrief of about 2 min (any phone), or upload a recording | Must-have | Planned: built; E2E with mocks; real phones and files pending |
| 4 | Debrief report: Q/A by track, quote + timestamp + why + fix, top 3 fixes, hedged | Must-have | Planned: built; E2E with mocks; real recording pending |
| 5 | Practise this question now: re-answer, before/after with deltas | Must-have | Planned: built; E2E with mocks |
| 6 | Delete interviewer audio after the report; delete-session | Must-have | Implemented (storage listing + E2E) |
| 7 | AI mock interview; pattern memory ("Roadmap preview" on the home page) | Roadmap | Prototype only |

## What's real and what's simulated

| Capability | Status |
|---|---|
| Recording, two-track tab + mic capture, offline outbox, uploads, deletion | Real code |
| Delivery metrics (fillers incl. Hinglish, pauses > 3 s, hedges, apologies, I/we, minimisers, WPM) | Real code, computed from word timestamps, unit tested |
| Quote verification (quotes must be found word for word in the transcript) | Real code, unit tested |
| Speech-to-text, debrief analysis, interviewer voice | Real with keys (ElevenLabs, Claude Opus 5.5); **mocked** without them, with a banner |
| 5 sessions labelled **Demo data** | **Simulated**. Hand-written transcripts with synthetic word timings and no audio. Metrics, delivery feedback, tags, interviewer silences and quote alignment are computed by the real code. |
| `[add number]` instead of invented figures | In the seeded fixes; not yet enforced in code for model output |

## How it works

```
Browser (Next.js client)                     Server (Next.js route handlers)
  MediaRecorder webm/opus, 1 s chunks          /api/debrief → consent check → session
  → IndexedDB while recording                  /api/uploads/sign → direct upload to storage (per-mode roles, consent)
  Tab capture: getDisplayMedia + mic           /api/debrief/[id]/analyze → STT per track → merge by offset
  (two files, start offsets kept)                → Claude (zod-validated JSON) → quotes aligned in code
  Outbox: retry with backoff                     → delivery metrics in code → delete interviewer audio
```

- **The code measures; the LLM judges content.** Fillers, pauses, hedges, pronouns, minimisers, numbers and WPM come from word timestamps (`lib/analysis/metrics.ts`). Claude returns schema-validated JSON for content only.
- **Quotes are verified.** The model gives only quote text. `lib/analysis/align.ts` finds it in the transcript, takes the timestamps from the words, and drops anything it can't find.
- **Fairness guard.** `lib/analysis/guards.ts` drops any feedback that mentions accent, pronunciation, mother tongue, fluency, grammar or "your English".
- **Adapters.** STT, LLM and TTS each sit behind an interface (`lib/adapters/*`) with a real and a mock implementation.

## Privacy and consent

- Recording or uploading a real interview requires confirming the interviewer was told and agreed. The confirmation time is stored, and the server refuses interviewer audio without it.
- After the report, the interviewer's audio and words are deleted; only the short quoted lines remain. Interviewer audio that is never analysed is purged after 24 hours (lazily, the next time the progress page loads; there's no scheduled job).
- Delete session removes all audio, transcripts and feedback for that session.
- Rewind gives no legal advice. Recording rules (for example India's DPDP Act and employer policies) are your responsibility and are not verified here.

## Known limitations

- **Live capture is desktop Chrome/Edge only, and needs "Also share tab audio".** Mobile browsers can't capture another tab; there, use the spoken debrief or upload.
- **Use headphones for live capture.** On speakers the mic also picks up the interviewer, and there's no echo removal between the tracks yet.
- **Uploads of one mixed file are diarised** and the interviewer is inferred. There's no confidence label or speaker confirmation yet.
- **A tab reload mid-call loses that recording.** Chunks are kept in IndexedDB, but there's no recovery screen.
- **Filler counts depend on the STT keeping disfluencies.** If a provider drops "um/uh", only word fillers are counted, and practice screens say so.
- **One shared demo account** behind a passcode; Demo data can't be deleted.
