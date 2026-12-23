// E2E for the browser build (docs/11-testing.md#e2e). Runs the production bundle under `vite preview`
// in headless Chromium. The Tauri shell is covered by `cargo test`; this covers the UI.
import { defineConfig, devices } from '@playwright/test';
import { SYNC_E2E, SYNC_URL } from './e2e/sync.ts';

const PORT = Number(process.env.E2E_PORT ?? 4179);

export default defineConfig({
  testDir: 'e2e',
  testMatch: '*.e2e.ts',
  timeout: 30_000,
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    viewport: { width: 1400, height: 900 },
    // New users follow the system theme; theme.e2e.ts covers light.
    colorScheme: 'dark',
    trace: 'off',
    // The offline shell (public/sw.js) would answer requests the tests route or count.
    serviceWorkers: 'block',
    launchOptions: { args: ['--autoplay-policy=no-user-gesture-required'] },
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1400, height: 900 }, colorScheme: 'dark' } }],
  webServer: [
    {
      // An `env` entry rather than `VAR=1 cmd`, which the Windows shell can't run.
      command: `bun run build && bunx vite preview --port ${PORT} --strictPort`,
      env: { VITE_TEST_SONGS: '1' },
      url: `http://localhost:${PORT}`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
    // The sync server for coop.e2e.ts (e2e/sync.ts): in CI, locally with E2E_SYNC=1.
    ...(SYNC_E2E
      ? [
          {
            command: 'bun e2e/sync-server.ts',
            url: `${SYNC_URL}/api/auth/key`,
            reuseExistingServer: false,
            timeout: 120_000,
          },
        ]
      : []),
  ],
});
