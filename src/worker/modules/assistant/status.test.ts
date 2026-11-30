import { beforeEach, describe, expect, it } from 'vitest';
import { PlatformSettingsSchema } from '../../../shared/contracts/settings.ts';
import { createApp } from '../../app.ts';
import { first, run } from '../../platform/db.ts';
import { type Kit, setupKit } from '../passes/pass-test-fixtures.ts';
import { setupTenantTestAuth, type TenantTestAuth } from '../passes/tenant-test-fixtures.ts';
import { clearSettingsCache } from '../settings/service.ts';

let kit: Kit;
let auth: TenantTestAuth;
let app: ReturnType<typeof createApp>;

beforeEach(async () => {
  kit = await setupKit();
  await run(kit.env.DB, `DELETE FROM settings WHERE key LIKE 'ai.%' OR key = 'assistant.enabled'`);
  clearSettingsCache(kit.env.DB);
  auth = await setupTenantTestAuth(kit);
  app = createApp({ stores: auth.stores, clock: kit.clock });
  kit.env.ANTHROPIC_API_KEY = 'test-key';
});

const status = async (headers = auth.admin()) => {
  const res = await app.request(
    `https://wallet.test/api/v1/assistant/status?orgId=${kit.org.id}`,
    { headers },
    kit.env,
  );
  return { res, body: (await res.json()) as Record<string, any> };
};

const DENIED = 403;
/** 2026-07-01 00:00 in Pacific/Auckland (UTC+12), the end of the June period. */
const PERIOD_END = 1782820800000;

const setting = async (scope: string, key: string, value: unknown) => {
  await run(
    kit.env.DB,
    `INSERT OR REPLACE INTO settings (scope, key, value, updated_by, updated_at) VALUES (?, ?, ?, NULL, 1)`,
    [scope, key, JSON.stringify(value)],
  );
  clearSettingsCache(kit.env.DB);
};

describe('GET /assistant/status', () => {
  it('is available with a key and nothing switched off', async () => {
    const { res, body } = await status();
    expect(res.status).toBe(200);
    expect(body).toMatchObject({ available: true, reason: null, paused: false });
    expect(body.credits.used).toBe(0);
    expect(body.credits.resetsAt).toBeGreaterThan(kit.clock.now());
  });

  it('is unavailable when the key is missing', async () => {
    delete kit.env.ANTHROPIC_API_KEY;
    expect((await status()).body).toMatchObject({ available: false, reason: 'no_key' });
  });

  it('is unavailable when ai.enabled is false', async () => {
    await setting('platform', 'ai.enabled', false);
    expect((await status()).body).toMatchObject({ available: false, reason: 'platform_off' });
  });

  it('is unavailable when the org turned the assistant off', async () => {
    await setting(`org:${kit.org.id}`, 'assistant.enabled', false);
    expect((await status()).body).toMatchObject({ available: false, reason: 'org_off' });
  });

  it('reports the plan allowance and the credits used this period', async () => {
    const preset = await first<{ value: string }>(
      kit.env.DB,
      `SELECT value FROM org_entitlement_values WHERE org_id = ? AND key = 'ai.credits'`,
      [kit.org.id],
    );
    await run(
      kit.env.DB,
      `INSERT INTO usage_daily (org_id, meter, local_day, quantity, utc_fallback) VALUES (?, 'ai_credits', '2026-06-01', 12, 0)`,
      [kit.org.id],
    );
    const { body } = await status();
    expect(body.credits.limit).toBe(Number(preset?.value));
    expect(body.credits.limit).not.toBeNull();
    expect(body.credits.used).toBe(12);
    expect(body.credits.timeZone).toBe('America/Los_Angeles');
  });

  it.each([
    ['starter', 'standard', 'Standard'],
    ['premium', null, null],
    ['enterprise', null, null],
    ['legacy', null, null],
  ])('offers the next plan up from %s', async (preset, id, name) => {
    await run(kit.env.DB, 'UPDATE org_entitlements SET preset = ? WHERE org_id = ?', [
      preset,
      kit.org.id,
    ]);
    const { body } = await status();
    expect(body.nextPlan).toEqual(id ? { id, name: expect.any(String) } : null);
    if (name) expect(body.nextPlan.name).not.toBe('');
  });

  it('is not for a caller without access to the org', async () => {
    const { res, body } = await status(auth.user());
    expect(res.status).toBe(DENIED);
    expect(body.code).toBe('FORBIDDEN');
  });

  it('is visible to a key that can see the Plan page, without templates:read', async () => {
    const headers = await auth.apiKey({ scopes: ['org:read'] });
    const { res, body } = await status(headers);
    expect(res.status).toBe(200);
    expect(body.available).toBe(true);
    expect(
      (
        await app.request(
          `https://wallet.test/api/v1/orgs/${kit.org.id}/plan`,
          { headers },
          kit.env,
        )
      ).status,
    ).toBe(200);
  });

  it('is refused to a key without org:read', async () => {
    const headers = await auth.apiKey({ scopes: ['templates:read'] });
    expect((await status(headers)).res.status).toBe(DENIED);
  });

  it('ends the period in the org time zone, not UTC', async () => {
    await setting(`org:${kit.org.id}`, 'org.timeZone', 'Pacific/Auckland');
    const { body } = await status();
    expect(body.credits.timeZone).toBe('Pacific/Auckland');
    expect(body.credits.resetsAt).toBe(PERIOD_END);
  });
});

describe('platform settings', () => {
  it('defaults and ranges', () => {
    const s = PlatformSettingsSchema.shape;
    expect(PlatformSettingsSchema.parse({})).toMatchObject({
      'ai.enabled': true,
      'ai.monthlyBudgetUsd': 190,
      'ai.freeShare': 25,
      'ai.orgDailyMax': 500,
      'ai.orgConcurrency': 1,
    });
    expect(s['ai.monthlyBudgetUsd'].safeParse(2001).success).toBe(false);
    expect(s['ai.monthlyBudgetUsd'].safeParse(0).success).toBe(true);
    expect(s['ai.freeShare'].safeParse(101).success).toBe(false);
    expect(s['ai.orgDailyMax'].safeParse(9).success).toBe(false);
    expect(s['ai.orgDailyMax'].safeParse(10000).success).toBe(true);
    expect(s['ai.orgConcurrency'].safeParse(0).success).toBe(false);
    expect(s['ai.orgConcurrency'].safeParse(4).success).toBe(false);
  });
});
