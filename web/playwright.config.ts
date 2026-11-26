import { defineConfig, devices } from "@playwright/test";

// End-to-end tests: the real server and client against fixture
// repositories (see e2e/server.mjs). Run with `npm run e2e`.
const port = Number(process.env.E2E_PORT ?? 8790);

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    trace: "retain-on-failure",
    viewport: { width: 1280, height: 800 },
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "firefox", use: { ...devices["Desktop Firefox"] } },
  ],
  webServer: {
    command: "node e2e/server.mjs",
    url: `http://127.0.0.1:${port}/api/v1/health`,
    // The first run builds the server.
    timeout: 10 * 60 * 1000,
    reuseExistingServer: !process.env.CI,
    stdout: "ignore",
    stderr: "pipe",
    // SIGTERM lets e2e/server.mjs stop both servers and delete its files
    // (the default, SIGKILL, leaves them behind).
    gracefulShutdown: { signal: "SIGTERM", timeout: 5000 },
  },
});
