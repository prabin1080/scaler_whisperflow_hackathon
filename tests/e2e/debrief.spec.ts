import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

async function answer(page: Page, ms = 1500) {
  const mic = page.getByTestId("mic-button");
  await expect(mic).toBeEnabled();
  await mic.click();
  await expect(page.getByTestId("recording-indicator")).toBeVisible();
  await page.waitForTimeout(ms);
  await mic.click();
}

/** Replaces the tab picker with a synthetic "meeting tab": a canvas video track plus (optionally) a tone as tab audio. */
async function stubTabCapture(page: Page, withAudio: boolean) {
  await page.addInitScript((withAudio) => {
    navigator.mediaDevices.getDisplayMedia = async () => {
      const canvas = Object.assign(document.createElement("canvas"), { width: 320, height: 180 });
      const g = canvas.getContext("2d")!;
      setInterval(() => g.fillRect(Math.random() * 300, Math.random() * 160, 10, 10), 100);
      const stream = canvas.captureStream(5);
      if (withAudio) {
        const ctx = new AudioContext();
        const osc = ctx.createOscillator();
        const dest = ctx.createMediaStreamDestination();
        osc.connect(dest);
        osc.start();
        dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
      }
      return stream;
    };
  }, withAudio);
}

async function debriefSession(page: Page, id: string) {
  const res = await page.request.get(`/api/sessions/${id}`);
  return res.json();
}

test("speak debrief → failure points, three fixes, practise this question now", async ({ page }) => {
  await page.goto("/debrief/new");
  await expect(page.getByTestId("mode-speak")).toBeChecked();
  await answer(page);
  await page.waitForURL(/\/debrief\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  await expect(page.getByTestId("failure-point").first()).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("failure-point").first().getByTestId("quote")).toContainText(/as per company standards/i);
  await expect(page.getByTestId("fixes").locator("li")).toHaveCount(3);
  await expect(page.locator("body")).toContainText(/likely|may have/i);
  await expect(page.locator("body")).not.toContainText(/accent|fluen|pronunc/i);
  const asked = page.getByTestId("asked-question");
  expect(await asked.count()).toBeGreaterThanOrEqual(2);
  await asked.filter({ hasText: "expected CTC" }).getByTestId("practise-now").click();
  await page.waitForURL(/\/again$/);
  await expect(page.getByTestId("question-text")).toHaveText("What is your expected CTC?");
  await answer(page);
  await expect(page.getByTestId("try-again")).toBeVisible({ timeout: 60_000 });
});

test("live capture → two tracks, interviewer audio deleted, real answer becomes 'before'", async ({ page, isMobile }) => {
  test.skip(isMobile, "tab capture is desktop-only");
  await stubTabCapture(page, true);
  await page.goto("/debrief/new");
  await page.getByTestId("mode-live").check();
  const mic = page.getByTestId("mic-button");
  await expect(mic).toBeDisabled(); // consent first
  await page.getByTestId("consent").check();
  await mic.click();
  await expect(page.getByTestId("live-meters")).toBeVisible();
  await page.waitForTimeout(2500);
  await mic.click();
  await page.waitForURL(/\/debrief\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  const id = page.url().split("/").pop()!;
  await expect(page.getByTestId("failure-point").first()).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("retention-note")).toContainText("Interviewer audio deleted");

  const d = await debriefSession(page, id);
  expect(d.session.result.files.map((f: { role: string }) => f.role).sort()).toEqual(["candidate", "interviewer"]);
  expect(d.session.config.consentAt).toBeTruthy();
  const interviewer = d.attempts.find((a: { track: string }) => a.track === "interviewer");
  expect(interviewer.audioUrl).toBeNull();
  expect(interviewer.words).toEqual([]);
  const candidate = d.attempts.find((a: { track: string; audioUrl: string | null }) => a.track === "candidate" && a.audioUrl);
  expect(candidate).toBeTruthy();
  // the interviewer file itself is gone from storage
  const ifile = d.session.result.files.find((f: { role: string }) => f.role === "interviewer");
  const gone = await page.request.get(`/api/files?path=${encodeURIComponent(ifile.path)}`);
  expect(gone.status()).not.toBe(200);

  // Practise the CTC question: the real answer (a clip of the mic track) is the "before"
  const ctc = page.getByTestId("asked-question").filter({ hasText: "expected CTC" });
  await expect(ctc).toContainText("Your real answer is saved");
  await ctc.getByTestId("practise-now").click();
  await page.waitForURL(/\/again$/);
  await answer(page);
  await expect(page.getByTestId("delta-table")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("tag-changes")).toContainText(/salary/i);
});

test("live capture without tab audio explains why and falls back to Speak", async ({ page, isMobile }) => {
  test.skip(isMobile, "tab capture is desktop-only");
  await stubTabCapture(page, false);
  await page.goto("/debrief/new");
  await page.getByTestId("mode-live").check();
  await page.getByTestId("consent").check();
  await page.getByTestId("mic-button").click();
  await expect(page.getByTestId("tab-error")).toContainText("No tab audio was shared");
  await expect(page.getByTestId("tab-error")).toContainText("Also share tab audio");
  await page.getByTestId("fallback-speak").click();
  await expect(page.getByTestId("mode-speak")).toBeChecked();
});

test("on a phone, live capture is unavailable and explains why", async ({ page, isMobile }) => {
  test.skip(!isMobile, "mobile-only check");
  await page.goto("/debrief/new");
  await expect(page.getByTestId("mode-live")).toBeDisabled();
  await expect(page.getByText("Needs desktop Chrome or Edge")).toBeVisible();
  await expect(page.getByTestId("mode-speak")).toBeChecked();
});

test("upload needs consent, then the whole recording is deleted after the debrief", async ({ page }) => {
  await page.goto("/debrief/new");
  await page.getByTestId("mode-upload").check();
  await page.getByTestId("upload-input").setInputFiles(path.resolve("tests/fixtures/answer.wav"));
  await expect(page.getByTestId("upload-submit")).toBeDisabled();
  await page.getByTestId("consent").check();
  await page.getByTestId("upload-submit").click();
  await page.waitForURL(/\/debrief\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  const id = page.url().split("/").pop()!;
  await expect(page.getByTestId("failure-point").first()).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("retention-note")).toContainText("Interviewer audio deleted");
  const d = await debriefSession(page, id);
  const mixed = d.attempts.find((a: { track: string }) => a.track === "mixed");
  expect(mixed.audioUrl).toBeNull();
  expect(mixed.words.every((w: { speaker: string }) => w.speaker === "candidate")).toBe(true);
  // the quoted excerpt survives
  await expect(page.getByTestId("failure-point").first().getByTestId("quote")).toContainText(/company standards/i);
});

test("consent is enforced by the API too", async ({ page }) => {
  const res = await page.request.post("/api/debrief", { data: { mode: "upload", consent: false } });
  expect(res.status()).toBe(400);
  expect((await res.json()).error.code).toBe("CONSENT_REQUIRED");
});

test("a session without consent can't upload interviewer audio", async ({ page }) => {
  const { id } = await (await page.request.post("/api/debrief", { data: { mode: "speak" } })).json();
  for (const role of ["interviewer", "candidate", "mixed"]) {
    const res = await page.request.post("/api/uploads/sign", { data: { sessionId: id, role, mime: "audio/webm", size: 1000 } });
    expect(res.status()).toBe(400);
  }
  const ok = await page.request.post("/api/uploads/sign", { data: { sessionId: id, role: "narration", mime: "audio/webm", size: 1000 } });
  expect(ok.status()).toBe(200);
  const bad = await page.request.post(`/api/debrief/${id}/analyze`, {
    data: { files: [{ role: "interviewer", path: `sessions/${id}/debrief/interviewer-x.webm`, mime: "audio/webm" }] },
  });
  expect(bad.status()).toBe(400);
  await page.request.delete(`/api/sessions/${id}`);
});
