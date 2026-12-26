// @ts-check
const { defineConfig, devices } = require('@playwright/test');

const PORT = Number(process.env.E2E_PORT || 5057);
// CI uses the bundled Playwright Chromium; locally you can set PLAYWRIGHT_CHANNEL=chrome
// (or msedge) to reuse an already-installed browser without downloading one.
const channel = process.env.PLAYWRIGHT_CHANNEL || undefined;

module.exports = defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
    acceptDownloads: true
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        channel
      }
    }
  ],
  webServer: {
    command: 'node server/src/server.js',
    url: `http://127.0.0.1:${PORT}/api/v1/health`,
    env: {
      ...process.env,
      PORT: String(PORT),
      NODE_ENV: 'test',
      FORCE_HTTPS: 'false',
      TRUST_PROXY: 'false',
      ALLOWED_ORIGINS: ''
    },
    reuseExistingServer: false,
    timeout: 30_000
  }
});
