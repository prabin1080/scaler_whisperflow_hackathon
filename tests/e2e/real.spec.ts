// Real-provider smoke test (ElevenLabs + Claude). Skipped unless REAL=1.
//   npm run fixtures
//   REAL=1 FAKE_AUDIO=tests/fixtures/answer-vague.wav npx playwright test real --project=desktop
import { expect, test } from "@playwright/test";

test.skip(process.env.REAL !== "1", "set REAL=1 to run against real providers");

test("real providers: answer → verbatim transcript with fillers → follow-up → evidence-backed report", async ({ page, request }) => {
  const health = await (await request.get("/api/health")).json();
  expect(health.mock).toBe(false);

  const { id } = await (
    await request.post("/api/sessions", { data: { config: { role: "Product Analyst", company: "a fintech", round: "hiring_manager", dreads: ["Expected salary"] } } })
  ).json();
  await page.goto(`/practise/${id}`);
  await page.getByTestId("start-interview").click();
  const mic = page.getByTestId("mic-button");

  // answer Q1 with the vague fixture (≈ 12 s of speech)
  await expect(mic).toBeEnabled({ timeout: 30_000 });
  await mic.click();
  await page.waitForTimeout(13_000);
  const t0 = Date.now();
  await mic.click();
  // the interviewer should probe a vague "we basically…" answer
  await expect(page.getByTestId("question-label")).toHaveText(/Follow-up|Question 2/, { timeout: 45_000 });
  console.log(`turn latency: ${((Date.now() - t0) / 1000).toFixed(1)} s → ${await page.getByTestId("question-label").textContent()}: ${await page.getByTestId("question-text").textContent()}`);

  const d = await (await request.get(`/api/sessions/${id}`)).json();
  const a = d.attempts[0];
  console.log("transcript:", a.transcript);
  expect(a.words.length).toBeGreaterThan(10);
  expect(a.metrics.fillers.count).toBeGreaterThan(0); // verbatim STT kept the fillers

  page.once("dialog", (dlg) => dlg.accept());
  await page.getByRole("button", { name: "End interview early" }).click();
  await page.waitForURL(/\/report$/);
  await expect(page.getByTestId("feedback-item").first()).toBeVisible({ timeout: 120_000 });
  await expect(page.getByText(/Analysing/)).toHaveCount(0, { timeout: 120_000 });
  for (const item of await page.getByTestId("feedback-item").all()) {
    await expect(item.getByTestId("quote")).toContainText(/at \d+:\d\d/);
  }
  await expect(page.locator("body")).not.toContainText(/accent|pronunciation|fluency|grammar/i);
});
