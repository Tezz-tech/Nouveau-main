import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests drive the real, built app against the real API with every integration mocked.
 * Build first: `npm run build -w client`. Run: `npm run e2e`.
 * Screenshots of each step are written to e2e/screenshots so the screens can be looked at.
 */
export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.spec.js',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:4173',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'phone', use: { ...devices['Pixel 7'] } },
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 860 } },
    },
  ],
  webServer: [
    {
      command: 'node e2e/stack.mjs',
      url: 'http://localhost:4100/api/health',
      timeout: 180_000,
      reuseExistingServer: false,
      stdout: 'pipe',
    },
    {
      command: 'npm run preview -w client -- --port 4173 --strictPort',
      url: 'http://localhost:4173',
      timeout: 60_000,
      reuseExistingServer: false,
      env: { API_URL: 'http://localhost:4100' },
    },
  ],
});
