import { defineConfig, devices } from "@playwright/test";
import path from "node:path";

const fixture = process.env.FAKE_AUDIO ?? path.resolve("tests/fixtures/answer.wav");
const fakeMedia = [
  "--use-fake-ui-for-media-stream",
  "--use-fake-device-for-media-stream",
  ...(process.env.FAKE_AUDIO !== "none" ? [`--use-file-for-fake-audio-capture=${fixture}`] : []),
  "--autoplay-policy=no-user-gesture-required",
];

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 180_000,
  expect: { timeout: 30_000 },
  workers: 1,
  reporter: [["list"]],
  globalSetup: "./tests/e2e/global-setup.ts",
  use: {
    baseURL: process.env.BASE_URL ?? "http://localhost:3000",
    storageState: "tests/e2e/.auth.json",
    permissions: ["microphone"],
    launchOptions: { args: fakeMedia },
    trace: "retain-on-failure",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], permissions: ["microphone"], launchOptions: { args: fakeMedia } } },
    { name: "android", use: { ...devices["Pixel 7"], permissions: ["microphone"], launchOptions: { args: fakeMedia } } },
  ],
});
