import { defineConfig, devices } from '@playwright/test';

// Runs against a stack that is already up: `docker compose up -d --build --wait`.
export default defineConfig({
  testDir: 'e2e-browser',
  outputDir: 'test-results',
  // One visitor at a time: tokens and sockets are limited per client address.
  workers: 1,
  forbidOnly: !!process.env['CI'],
  reporter: 'list',
  use: {
    baseURL: process.env['BASE_URL'] ?? 'http://127.0.0.1:3040',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'desktop',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1280, height: 800 },
      },
    },
    {
      name: 'phone',
      // An Android phone for its user agent and touch, at the narrowest width.
      use: { ...devices['Pixel 7'], viewport: { width: 375, height: 667 } },
    },
  ],
});
