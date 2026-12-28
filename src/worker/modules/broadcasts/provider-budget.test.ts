import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../app.ts';
import { all, run } from '../../platform/db.ts';
import { runBroadcast } from '../../workflows/broadcast.ts';
import { getPass } from '../passes/repo-read-pass.ts';
import { clearSettingsCache } from '../settings/service.ts';
import { getWalletInstance } from '../wallet-providers/instance.ts';
import { budgetOutcomes, providerBudgets } from '../wallet-providers/notify-budget.ts';
import {
  setWalletProvidersEnabledForTest,
  walletProviderDisabledReason,
} from '../wallet-providers/provider-policy.ts';
import { type BroadcastAuth, type BroadcastKit, broadcastAuth, broadcastKit } from './test-kit.ts';

// The Worker setup loads provider policy before this file. Reset before importing the mock consumers.
vi.hoisted(() => {
  vi.resetModules();
});

// The Google copy is stubbed as live; the provider runtime itself is tested elsewhere.
vi.mock('../wallet-providers/instance.ts', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getWalletInstance: vi.fn(async () => ({ lifecycle: 'active' })),
}));

vi.mock('../wallet-providers/provider-policy.ts', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  walletProviderDisabledReason: vi.fn(async () => null),
}));
// Both wallets are on for the org; enrolment itself is tested with the channel gate.
vi.mock('../channels/gate.ts', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  channelOn: vi.fn(async () => true),
}));

const ORIGIN = 'https://wallet.test';
let kit: BroadcastKit;
let auth: BroadcastAuth;
let app: ReturnType<typeof createApp>;
let restore: (() => void) | undefined;

beforeAll(async () => {
  restore = setWalletProvidersEnabledForTest(true);
  kit = await broadcastKit();
  // Apple's own limit stays out of the way: only the other wallets' limits are under test.
  await run(
    kit.env.DB,
    "INSERT INTO settings (scope, key, value, updated_at) VALUES ('platform', 'push.budgetPerDay', '10', ?)",
    [kit.clock.now()],
  );
  clearSettingsCache(kit.env.DB);
  auth = await broadcastAuth(kit, ORIGIN);
  app = createApp({ stores: auth.stores, clock: kit.clock });
});

afterAll(() => restore?.());

const stepRun = {
  do: async (_n: string, a: unknown, b?: unknown) =>
    await ((typeof a === 'function' ? a : b) as () => Promise<unknown>)(),
} as unknown as Parameters<typeof runBroadcast>[3];

async function send(text: string) {
  const before = kit.broadcast.created.length;
  const res = await app.request(
    `${ORIGIN}/api/v1/broadcasts`,
    {
      method: 'POST',
      headers: { ...auth.admin(), 'content-type': 'application/json' },
      body: JSON.stringify({
        orgId: kit.org.id,
        kind: 'message',
        target: { templateIds: [kit.messaging.id] },
        patch: { message: text },
      }),
    },
    kit.env,
  );
  expect(res.status).toBe(201);
  const { id } = (await res.json()) as { id: string };
  await runBroadcast(
    kit.env,
    kit.broadcast.created.at(before)?.id ?? '',
    { broadcastId: id },
    stepRun,
    undefined,
    kit.clock,
  );
  await kit.settle();
}

const applied = async (passId: string) =>
  (
    await all<{ data: string }>(
      kit.env.DB,
      "SELECT data FROM pass_events WHERE pass_id = ? AND kind = 'message.applied' ORDER BY at, id",
      [passId],
    )
  ).map((r) => JSON.parse(r.data) as { providers?: Record<string, string> });

describe('broadcast budget per wallet', () => {
  it('reads only the Google gate and instance', async () => {
    const pass = await kit.makePass();
    vi.mocked(getWalletInstance).mockClear();
    vi.mocked(walletProviderDisabledReason).mockClear();
    await providerBudgets(kit.ctx, (await getPass(kit.env.DB, pass.id)) ?? pass);
    const providers = [
      ...vi.mocked(getWalletInstance).mock.calls.map((c) => c[1].provider),
      ...vi.mocked(walletProviderDisabledReason).mock.calls.map((c) => c[1]),
    ];
    expect(providers.length).toBeGreaterThan(0);
    expect(providers.every((p) => p === 'google')).toBe(true);
  });

  it('defers a message that fits and counts nothing the ledger does not hold', async () => {
    const pass = await kit.makePass();
    const budgets = async () =>
      providerBudgets(kit.ctx, (await getPass(kit.env.DB, pass.id)) ?? pass);
    expect(await budgets()).toEqual({
      google: { used: 0, limit: 3, resetsAt: null },
    });
    for (const text of ['One', 'Two', 'Three', 'Four']) {
      await send(text);
      kit.clock.advance(1000);
    }
    // Nothing is in the ledger: every message is deferred and nothing is counted.
    const events = await applied(pass.id);
    expect(events.map((e) => e.providers?.google)).toEqual([
      'deferred',
      'deferred',
      'deferred',
      'deferred',
    ]);
    expect(events.every((e) => !('samsung' in (e.providers ?? {})))).toBe(true);
    expect((await budgets()).google).toMatchObject({ used: 0, limit: 3 });
    // The ledger (wallet_google_messages) is what a real send fills: wallet-providers/google-messages-history.test.ts
    // proves the budget fills, spends on a quota refusal and rolls on.
    expect(budgetOutcomes(await budgets())).toEqual({ google: 'deferred' });
  });
});
