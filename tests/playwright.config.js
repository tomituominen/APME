// @ts-check
const { defineConfig, devices } = require("@playwright/test");

/*  Every spec runs in all three engines (CI runs one job per browser).
    Pick engines locally with --project, e.g. `npm test -- --project=chromium`. */
const viewport = { width: 1280, height: 800 };

module.exports = defineConfig({
  testDir: "./specs",
  fullyParallel: true,
  reporter: "list",
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"], viewport } },
    { name: "firefox", use: { ...devices["Desktop Firefox"], viewport } },
    { name: "webkit", use: { ...devices["Desktop Safari"], viewport } },
  ],
});
