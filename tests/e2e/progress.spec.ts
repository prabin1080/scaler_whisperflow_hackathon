import { execSync } from "node:child_process";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

// Starts from a clean slate: only the 5 seeded demo sessions.
async function resetToSeed(request: APIRequestContext) {
  execSync("npx tsx scripts/seed.ts", { stdio: "pipe" });
  const p = await (await request.get("/api/progress")).json();
  for (const s of p.sessions) if (!s.isDemo) expect((await request.delete(`/api/sessions/${s.id}`)).ok()).toBe(true);
}

/** A real (mock-provider) session where the candidate ducks the salary question. */
async function sessionThatDucksSalary(request: APIRequestContext) {
  const { id } = await (await request.post("/api/sessions", { data: { config: { role: "Product Analyst", company: "a fintech", round: "hr", dreads: [] } } })).json();
  const d = await (await request.get(`/api/sessions/${id}`)).json();
  const ctc = d.questions.find((q: { intent: string }) => q.intent === "expected_ctc");
  const res = await request.post("/api/attempts", {
    multipart: {
      audio: { name: "a.webm", mimeType: "audio/webm", buffer: Buffer.from("fake-audio") },
      meta: JSON.stringify({ sessionId: id, questionId: ctc.id, clientId: `e2e-${Date.now()}`, durationMs: 4000, interrupted: false, retake: false }),
    },
  });
  expect(res.ok()).toBe(true);
  await request.post(`/api/sessions/${id}/report`);
  await expect
    .poll(async () => (await (await request.get(`/api/sessions/${id}`)).json()).attempts.every((a: { status: string }) => a.status === "analyzed"), { timeout: 30_000 })
    .toBe(true);
  return id;
}

test("pattern memory: seeded history + one new session → 'In 4 of your last 5 sessions…'", async ({ page, request }) => {
  await resetToSeed(request);

  await page.goto("/progress");
  await expect(page.getByTestId("session-row")).toHaveCount(5);
  await expect(page.getByTestId("session-row").filter({ hasText: "Demo data" })).toHaveCount(5);
  // demo rows can't be deleted (the live link is shared)
  await expect(page.getByTestId("session-row").getByTestId("delete-session")).toHaveCount(0);
  const salary = page.locator('[data-testid="pattern"][data-tag="salary_no_number"]');
  await expect(salary).toContainText("In 4 of your last 5 sessions, you avoided giving a number when asked about salary.");
  await expect(page.getByTestId("pattern").first()).toHaveAttribute("data-tag", "salary_no_number");

  await sessionThatDucksSalary(request);
  await page.reload();
  await expect(salary).toContainText("In 4 of your last 5 sessions, you avoided giving a number when asked about salary.");
  await expect(page.getByTestId("pattern").first()).toHaveAttribute("data-tag", "salary_no_number");

  // evidence quotes are shown, demo ones labelled
  await salary.getByText(/See what you said/).click();
  await expect(salary.locator("li")).toHaveCount(4);
  await expect(salary.locator("li").filter({ hasText: "Demo data" })).toHaveCount(3);

  // trends render with a table fallback
  await expect(page.getByRole("region", { name: "Fillers per minute" })).toBeVisible();

  // practise straight from the pattern: opens Say it again on the latest CTC answer
  await salary.getByTestId("practise-pattern").click();
  await page.waitForURL(/\/again$/);
  await expect(page.getByTestId("question-text")).toHaveText(/expected CTC/i);
  await answerOnce(page);
  await expect(page.getByTestId("delta-table")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("tag-changes")).toContainText(/salary/i);
});

test("delete removes a session, its audio and its transcripts", async ({ page, request }) => {
  const id = await sessionThatDucksSalary(request);
  const before = await (await request.get(`/api/sessions/${id}`)).json();
  const audio = before.attempts[0].audioUrl as string;
  expect(audio).toBeTruthy();
  expect((await request.get(audio)).status()).toBe(200);

  await page.goto(`/practise/${id}/report`);
  page.once("dialog", (d) => d.accept());
  await page.getByTestId("delete-session").click();
  await page.waitForURL(/\/progress$/);
  expect((await request.get(`/api/sessions/${id}`)).status()).toBe(404);
  expect((await request.get(audio)).status()).not.toBe(200);
});

test("demo data can't be deleted, even through the API", async ({ request }) => {
  const res = await request.delete("/api/sessions/00000000-0000-4000-8000-000000000001");
  expect(res.status()).toBe(400);
  expect((await request.get("/api/sessions/00000000-0000-4000-8000-000000000001")).ok()).toBe(true);
});

async function answerOnce(page: Page) {
  const mic = page.getByTestId("mic-button");
  await mic.click();
  await expect(page.getByTestId("recording-indicator")).toBeVisible();
  await page.waitForTimeout(1500);
  await mic.click();
}
