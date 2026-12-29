import { defineConfig, devices } from "@playwright/test";

// Journeys run against a live local stack. BASE_URL chooses which one.
const GPU = ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"];
export default defineConfig({
  testDir: "tests/journeys",
  outputDir: "../tmp/phase2/results",
  timeout: 45_000,
  expect: { timeout: 8_000 },
  fullyParallel: true,
  // One at a time is kinder to a busy computer: JOURNEY_WORKERS=1.
  workers: Number(process.env.JOURNEY_WORKERS ?? 2),
  retries: 0,
  forbidOnly: true,
  reporter: [["list"], ["json", { outputFile: "../tmp/phase2/journeys.json" }]],
  use: { baseURL: process.env.BASE_URL ?? "http://localhost:30080", trace: "off", screenshot: "off", video: "off", locale: "en-AU", timezoneId: "America/New_York" },
  projects: [
    { name: "desktop", testIgnore: /phone|smoke/, use: { ...devices["Desktop Chrome"], channel: "chromium", viewport: { width: 1440, height: 900 }, launchOptions: { args: process.platform === "win32" ? GPU : [] } } },
    { name: "phone", testMatch: /phone/, use: { ...devices["Pixel 7"], channel: "chromium", viewport: { width: 390, height: 844 }, launchOptions: { args: process.platform === "win32" ? GPU : [] } } },
    { name: "firefox", testMatch: /smoke/, use: { ...devices["Desktop Firefox"], viewport: { width: 1440, height: 900 } } },
  ],
});
