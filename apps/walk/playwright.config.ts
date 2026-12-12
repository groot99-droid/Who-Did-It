import { defineConfig } from '@playwright/test';

// The pre-installed Chromium is used as-is (never `playwright install`), as in apps/client.
const executablePath =
  process.env.WDI_CHROMIUM ??
  (process.env.PLAYWRIGHT_BROWSERS_PATH ? `${process.env.PLAYWRIGHT_BROWSERS_PATH}/chromium` : undefined);

const SERVER_PORT = 2567;
const SERVER_URL = `http://localhost:${SERVER_PORT}`;

export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  expect: { timeout: 20_000 },
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:4174',
    trace: 'retain-on-failure',
    launchOptions: {
      ...(executablePath ? { executablePath } : {}),
      // Software WebGL in headless CI.
      args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    },
  },
  projects: [
    { name: 'phone', use: { viewport: { width: 390, height: 844 } } },
    { name: 'laptop', use: { viewport: { width: 1280, height: 720 } } },
  ],
  webServer: [
    {
      // The real authoritative server, from source, for net.spec.ts (R13.4); the other specs never connect.
      command: 'pnpm --filter @wdi/server serve',
      env: { PORT: String(SERVER_PORT) },
      url: `${SERVER_URL}/health`,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
    {
      command: 'pnpm exec vite build && pnpm exec vite preview --port 4174 --strictPort',
      // Built against that server, not the production one of .env.production.
      env: { VITE_SERVER_URL: SERVER_URL },
      url: 'http://localhost:4174/Who-Did-It/walk/',
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
  ],
});
