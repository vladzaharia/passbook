// Production's configuration: every wallet cell released by the shipped RELEASE and its migrated rows,
// the org not enrolled. Nothing may call a provider or queue a wallet job.
import { env } from 'cloudflare:workers';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { fakeAuth, linkToken, makeSession, makeUser } from '../../../../test/helpers/index.ts';
import type { Mode } from '../../../shared/contracts/common.ts';
import type { WalletProvider } from '../../../shared/contracts/wallet-providers.ts';
import { createApp } from '../../app.ts';
import { createSessionStore } from '../auth/sessions.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { enqueuePassEmail } from '../delivery/issuance-intent.ts';
import { handleEmailSend } from '../delivery/jobs.ts';
import { type Kit, setupKit } from '../passes/pass-test-fixtures.ts';
import { enqueueCredentialChecks } from './account-check.ts';
import { syncGoogleClassReviews } from './google-review-sync.ts';
import { setWalletReleaseForTest } from './provider-policy.ts';
import { RELEASE } from './release.ts';
import { sweepStrandedRevokes } from './revoke-retry.ts';
import { drainWalletProviderSync } from './sync.ts';

const ORIGIN = 'https://wallet.test';
let kit: Kit;
let restore: (() => void) | undefined;

beforeAll(async () => {
  // The setup file starts dark; production's rows and constant are what ships.
  for (const provider of Object.keys(RELEASE) as WalletProvider[])
    for (const mode of Object.keys(RELEASE[provider]) as Mode[])
      await env.DB.prepare(
        'UPDATE wallet_provider_releases SET state = ? WHERE provider = ? AND mode = ?',
      )
        .bind(RELEASE[provider][mode], provider, mode)
        .run();
  kit = await setupKit();
});

afterEach(() => {
  restore?.();
  restore = undefined;
  vi.restoreAllMocks();
});

const NO_CALLS = ['wallet_provider_instances', 'wallet_provider_offer_refs'];

async function expectQuiet(fetchSpy: ReturnType<typeof vi.spyOn>) {
  expect(fetchSpy).not.toHaveBeenCalled();
  expect(
    kit.queue.sent.filter((m) => String((m as { kind?: string }).kind).startsWith('wallet')),
  ).toEqual([]);
  for (const table of NO_CALLS)
    expect((await kit.env.DB.prepare(`SELECT 1 FROM ${table}`).all()).results).toEqual([]);
}

describe.each(['live', 'test'] as const)('as production, org not enrolled, %s mode', (mode) => {
  it('serves the pass page, portal list, holder email and minute hooks without a wallet call', async () => {
    restore = setWalletReleaseForTest('released');
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('no network'));
    const holder = await makeUser(kit.fx);
    const pass = await kit.pass({ mode, holderEmail: holder.primaryEmail });
    const { headers } = await makeSession(kit.fx, { userId: holder.id });
    const app = createApp({
      stores: { ...fakeAuth(ORIGIN).stores, sessions: createSessionStore(kit.env, kit.clock) },
      clock: kit.clock,
    });
    const get = (path: string, h: Record<string, string> = {}) =>
      app.request(`${ORIGIN}${path}`, { headers: h }, kit.env);

    const view = await get(`/p/${await linkToken(kit.env, pass)}`, { accept: 'text/html' });
    expect(view.status).toBe(200);
    const page = await view.text();
    expect(page).not.toContain('/wallet/google');
    expect(page).not.toContain('/wallet/samsung');

    const list = await get('/api/v1/me/passes', headers);
    expect(list.status).toBe(200);
    expect(JSON.stringify(await list.json())).not.toContain('"wallet"');

    const { outboxId } = await enqueuePassEmail(jobCtxOf(kit), {
      passId: pass.id,
      to: holder.primaryEmail,
      attach: false,
      expected: pass,
    });
    await handleEmailSend({ kind: 'email.send', outboxId }, jobCtxOf(kit));
    const sent = kit.mailer.sent.at(-1);
    expect(sent?.html).not.toContain('/wallet/google');

    for (const hook of [
      drainWalletProviderSync,
      syncGoogleClassReviews,
      sweepStrandedRevokes,
      enqueueCredentialChecks,
    ])
      await hook(jobCtxOf(kit));
    await expectQuiet(fetchSpy);
  });
});
