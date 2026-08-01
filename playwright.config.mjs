import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./frontend/tests",
  fullyParallel: false,
  reporter: "list",
  use: {
    browserName: "chromium",
    headless: true,
  },
});
