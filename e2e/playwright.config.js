// Browser smoke tests for the three portals. They run against a running stack:
//   local: npm run stack:up && npm run seed:demo -w @curacare/node-api && npm run test:e2e
//   CI:    started by .github/workflows/ci.yml
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  timeout: 45_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never', outputFolder: '../playwright-report' }]] : 'list',
  outputDir: '../test-results',
  use: {
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    colorScheme: 'dark',
  },
  projects: [
    {
      name: 'desktop',
      use: {
        ...devices['Desktop Chrome'],
        // A fake microphone (a repeating tone) for the spoken-answer test.
        launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] },
        permissions: ['microphone'],
      },
    },
    { name: 'mobile', use: { ...devices['Pixel 7'] }, testMatch: /landing\.spec\.js/ },
  ],
});
