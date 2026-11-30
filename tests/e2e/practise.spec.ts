import { expect, test, type Page } from "@playwright/test";

async function answer(page: Page, ms = 1500) {
  const mic = page.getByTestId("mic-button");
  await expect(mic).toBeEnabled();
  await mic.click();
  await expect(page.getByTestId("recording-indicator")).toBeVisible();
  await page.waitForTimeout(ms);
  await mic.click();
}

test("setup → 5-question mock with a follow-up and an interrupt → report → say it again", async ({ page }) => {
  // ---- Step 1: spoken setup
  await page.goto("/practise/new");
  await expect(page.getByRole("heading", { name: "Tell me about your interview." })).toBeVisible();
  await answer(page);
  for (const q of ["Tell me briefly about your background", "career gap", "which question do you dread"]) {
    await expect(page.getByRole("heading", { name: new RegExp(q, "i") })).toBeVisible();
    await answer(page);
  }
  await expect(page.getByRole("heading", { name: "Check your interview details" })).toBeVisible();
  await expect(page.getByLabel("Role", { exact: true })).toHaveValue("Product Analyst");
  await expect(page.getByLabel("Round", { exact: true })).toHaveValue("hiring_manager");
  await page.getByText("Timing settings").click();
  await page.getByLabel("Stop me after (s)").fill("10");
  await page.getByTestId("confirm-setup").click();

  // ---- Step 2: mock interview
  await page.waitForURL(/\/practise\/[0-9a-f-]{36}$/);
  await page.getByTestId("start-interview").click();
  const seen: string[] = [];
  let interrupted = false;
  for (let turn = 0; turn < 14; turn++) {
    if (/\/report$/.test(page.url())) break;
    const label = page.getByTestId("question-label");
    await expect(label).toBeVisible();
    const text = (await page.getByTestId("question-text").textContent()) ?? "";
    seen.push(`${await label.textContent()}: ${text}`);
    if (!interrupted && /Question 1 of/.test((await label.textContent()) ?? "")) {
      // run past the 10 s limit to trigger the polite interrupt
      const mic = page.getByTestId("mic-button");
      await mic.click();
      await expect(page.getByTestId("question-text")).toHaveText(/Let me stop you there/, { timeout: 20_000 });
      interrupted = true;
      continue;
    }
    await answer(page);
    await page.waitForFunction(
      (prev) => location.pathname.endsWith("/report") || document.querySelector('[data-testid="question-text"]')?.textContent !== prev,
      text,
      { timeout: 60_000 },
    );
  }
  console.log(seen.join("\n"));
  await page.waitForURL(/\/report$/, { timeout: 60_000 });
  expect(seen.filter((s) => s.startsWith("Follow-up")).length).toBeGreaterThanOrEqual(1);
  expect(seen.some((s) => s.includes("Let me stop you there"))).toBe(true);
  expect(seen.filter((s) => s.startsWith("Question")).length).toBe(5);

  // ---- Step 3: report
  await expect(page.getByRole("heading", { name: "Your feedback" })).toBeVisible();
  await expect(page.getByText(/Analysing/)).toHaveCount(0, { timeout: 90_000 });
  const items = page.getByTestId("feedback-item");
  expect(await items.count()).toBeGreaterThan(3);
  // every item has a quote with an m:ss timestamp, a why and a fix
  for (const item of await items.all()) {
    await expect(item.getByTestId("quote")).toContainText(/at \d+:\d\d/);
    await expect(item).toContainText("Why it matters:");
    await expect(item).toContainText(/Try this:|Keep it:/);
  }
  const tags = await items.evaluateAll((els) => els.map((e) => e.getAttribute("data-tag")));
  expect(tags).toContain("salary_no_number");
  expect(tags).toContain("filler_heavy");
  // nothing about accent or fluency, ever
  await expect(page.locator("body")).not.toContainText(/accent|fluen|pronunc|grammar/i);
  // tapping a quote seeks the recording to that moment
  const quote = items.first().getByTestId("quote");
  const startMs = Number(await quote.getAttribute("data-start-ms"));
  await quote.click();
  await page.waitForFunction(
    (start) => {
      const el = (window as unknown as { __rewindPlayer: () => HTMLAudioElement | null }).__rewindPlayer();
      if (!el || !el.src.includes("/api/files")) return false;
      const pos = el.currentTime * 1000;
      return Math.abs(pos - Math.max(0, start - 300)) < 1500 || el.ended || (Number.isFinite(el.duration) && el.currentTime >= el.duration - 0.2);
    },
    startMs,
    { timeout: 10_000 },
  );

  // ---- Step 4: say it again (on the CTC question, which ducked the number)
  const ctcCard = page.locator("section", { has: page.getByRole("heading", { name: "What is your expected CTC?" }) });
  await ctcCard.getByTestId("say-it-again").click();
  await page.waitForURL(/\/again$/);
  await expect(page.getByText("This time, try to:")).toBeVisible();
  await answer(page, 2000);
  await expect(page.getByTestId("delta-table")).toBeVisible({ timeout: 60_000 });
  const fillersRow = page.getByTestId("delta-table").locator('tr[data-key="fillers"]');
  await expect(fillersRow.locator("td").nth(0)).toHaveText(/^\d+$/);
  await expect(fillersRow.locator("td").nth(1)).toContainText("better");
  await expect(page.getByTestId("tag-changes")).toContainText("Fixed");
  await expect(page.getByTestId("tag-changes")).toContainText(/number when asked about salary|salary/i);
  await page.getByTestId("play-before-after").click();
  await expect(page.getByTestId("play-before-after")).toContainText(/Playing (before|after)/);
});
