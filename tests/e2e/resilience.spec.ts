import { expect, test } from "@playwright/test";

async function newInterview(request: import("@playwright/test").APIRequestContext) {
  const res = await request.post("/api/sessions", { data: { config: { role: "Product Analyst", company: "a fintech", round: "hr", dreads: [] } } });
  return (await res.json()).id as string;
}

test("network drop mid-upload: recording is kept, banner shows, upload completes when back online", async ({ page, context, request }) => {
  const id = await newInterview(request);
  await page.goto(`/practise/${id}`);
  await page.getByTestId("start-interview").click();
  await expect(page.getByTestId("question-label")).toHaveText(/Question 1 of 5/);
  const mic = page.getByTestId("mic-button");
  await mic.click();
  await expect(page.getByTestId("recording-indicator")).toBeVisible();
  await page.waitForTimeout(1500);

  await context.setOffline(true);
  await mic.click(); // stop → upload fails
  await expect(page.getByText(/offline|saved on this device/i).first()).toBeVisible({ timeout: 15_000 });
  // the answer is persisted in IndexedDB while offline
  const queued = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const req = indexedDB.open("keyval-store");
        req.onsuccess = () => {
          const tx = req.result.transaction("keyval", "readonly");
          const get = tx.objectStore("keyval").get("outbox:index");
          get.onsuccess = () => resolve((get.result ?? []).length);
        };
      }),
  );
  expect(queued).toBe(1);
  await page.waitForTimeout(2000);
  await expect(page.getByTestId("question-label")).toHaveText(/Question 1 of 5/); // still waiting, not lost

  await context.setOffline(false);
  await expect(page.getByTestId("question-label")).not.toHaveText(/Question 1 of 5/, { timeout: 30_000 });
  const d = await (await request.get(`/api/sessions/${id}`)).json();
  expect(d.attempts.filter((a: { attemptNo: number }) => a.attemptNo === 1).length).toBe(1); // exactly once, no duplicates
});

test("microphone denied: plain instructions and a retry", async ({ page, request }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("Permission denied", "NotAllowedError"));
  });
  const id = await newInterview(request);
  await page.goto(`/practise/${id}`);
  await page.getByTestId("start-interview").click();
  await page.getByTestId("mic-button").click();
  const help = page.getByTestId("mic-help");
  await expect(help).toContainText("Microphone is blocked");
  await expect(help).toContainText("Android Chrome");
  await expect(help.getByRole("button", { name: /try again/i })).toBeVisible();
  // setup screen offers typing as a way through
  await page.goto("/practise/new");
  await page.getByTestId("mic-button").click();
  await expect(page.getByTestId("mic-help")).toBeVisible();
  await page.getByRole("button", { name: "Type instead" }).click();
  await expect(page.getByLabel("Type your answer")).toBeVisible();
});

test("API errors are shown in plain words with a retry", async ({ page, request }) => {
  const id = await newInterview(request);
  await page.route("**/api/attempts", (route) =>
    route.fulfill({ status: 422, contentType: "application/json", body: JSON.stringify({ error: { code: "STT_NO_SPEECH", message: "We couldn't hear any speech in that answer. Check your mic and try again.", retryable: false } }) }),
  );
  await page.goto(`/practise/${id}`);
  await page.getByTestId("start-interview").click();
  const mic = page.getByTestId("mic-button");
  await mic.click();
  await page.waitForTimeout(1000);
  await mic.click();
  await expect(page.getByRole("alert").filter({ hasText: "hear any speech" })).toBeVisible();
  await expect(page.getByTestId("question-label")).toHaveText(/Question 1 of 5/); // can simply re-record
  await expect(mic).toBeEnabled();
});
