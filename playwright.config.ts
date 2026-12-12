import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { defineConfig } from '@playwright/test';

function loadEnvDefaults(): Record<string, string> {
  const result: Record<string, string> = {};
  const envPath = path.resolve(process.cwd(), '.env');
  if (existsSync(envPath)) {
    const raw = readFileSync(envPath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) {
        continue;
      }
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx > 0) {
        const key = trimmed.slice(0, eqIdx).trim();
        const val = trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
        result[key] = val;
      }
    }
  }
  return result;
}

const fileEnv = loadEnvDefaults();
const apiPort = process.env.E2E_API_PORT ?? '3100';
const webPort = process.env.E2E_WEB_PORT ?? '5174';
const databaseUrl =
  process.env.TEST_DATABASE_URL ??
  fileEnv.TEST_DATABASE_URL ??
  process.env.DATABASE_URL ??
  fileEnv.DATABASE_URL ??
  'postgres://tandem:tandem@localhost:5433/tandem_test';
const jwtSecret =
  process.env.JWT_SECRET ??
  fileEnv.JWT_SECRET ??
  'tandem-e2e-test-jwt-secret-key-at-least-32-chars';

const localChromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const useSystemChrome = existsSync(localChromePath);

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 45_000,
  expect: {
    timeout: 10_000
  },
  use: {
    baseURL: `http://localhost:${webPort}`,
    viewport: { width: 1280, height: 800 },
    ...(useSystemChrome
      ? {
          launchOptions: {
            executablePath: localChromePath
          }
        }
      : {})
  },
  webServer: [
    {
      command: 'node api/dist/server.js',
      url: `http://127.0.0.1:${apiPort}/health`,
      reuseExistingServer: false,
      timeout: 30_000,
      env: {
        NODE_ENV: 'test',
        PORT: apiPort,
        RUN_MIGRATIONS: 'true',
        DATABASE_URL: databaseUrl,
        JWT_SECRET: jwtSecret,
        JWT_EXPIRES_IN: '1d',
        CORS_ORIGIN: `http://localhost:${webPort}`,
        LOG_LEVEL: 'warn'
      }
    },
    {
      command: `node ../node_modules/vite/bin/vite.js preview --port ${webPort} --strictPort`,
      cwd: path.resolve(process.cwd(), 'web'),
      url: `http://localhost:${webPort}/login`,
      reuseExistingServer: false,
      timeout: 30_000,
      env: {
        VITE_PROXY_TARGET: `http://127.0.0.1:${apiPort}`
      }
    }
  ]
});
