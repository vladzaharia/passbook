import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config.ts';
import { e2eWebServer } from './tools/lib/e2e-web-server.ts';

// Google and Samsung are released in production, but its providers are real. These specs need a server built with
// the e2e release, which sends every provider call to test/mock-wallets (docs/design/wallet-providers/e2e-release.md).
export const WALLET_SPECS = /\d+-wallets-[\w-]+\.spec\.ts/;

export default defineConfig({
  ...base,
  // auth.setup.ts refuses a server that does not match: the e2e release here, any server elsewhere.
  metadata: { walletsRelease: true },
  projects: [
    { name: 'setup', testMatch: /auth\.setup\.ts/, use: { ...devices['Desktop Chrome'] } },
    {
      name: 'wallets',
      testMatch: WALLET_SPECS,
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: e2eWebServer({ WALLET_E2E_RELEASE: '1' }),
});
