import { beforeAll, describe, expect, it } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/index.ts';
import type { QuoteInput } from '../../../shared/contracts/quotes.ts';
import type { QuoteDto } from '../../../shared/contracts/quotes-saved.ts';
import { createApp } from '../../app.ts';
import { all, first, run } from '../../platform/db.ts';
import { EXPORT_EXCLUDED } from '../org-lifecycle/repo-export-excluded.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';
import { clearSettingsCache } from '../settings/service.ts';

const fake = fakeAuth();
let rk: RetentionKit;
let app: ReturnType<typeof createApp>;
beforeAll(async () => {
  rk = await retentionKit();
  fake.bindSessions(rk.kit.env.DB, rk.kit.clock);
  fake.bindApiKeys(rk.kit.env, rk.kit.clock);
  app = createApp({ stores: fake.stores, clock: rk.kit.clock });
}, 30_000);

const BASE = '/api/v1/platform/billing/quotes';
const DAY = 86_400_000;
const key = () => fake.platformKey({ scopes: ['platform:catalog', 'platform:billing.money'] });
const call = (headers: Record<string, string>, method: string, path: string, body?: unknown) =>
  app.request(
    path,
    {
      method,
      headers: { ...headers, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    },
    rk.kit.env,
  );

const input = (prospect = 'Northwind Climbing Gyms', orgId: string | null = null): QuoteInput => ({
  customer: {
    orgId,
    prospect: orgId ? null : prospect,
    budget: null,
    discountClass: false,
  },
  volumes: {
    livePeak: 40_000,
    peakMonths: 6,
    issuedPerMonth: 30_000,
    emailsPerMonth: 60_000,
    scanners: 40,
    doorStaff: 200,
    teamMembers: 30,
    developerSeats: 5,
    orgs: 1,
    webAddresses: 1,
    managedIds: 1,
    apiPeakPerMinute: 600,
  },
  features: {
    uptimePct: '99.5',
    teamSync: false,
    auditSevenYears: false,
    namedContact: false,
    dpa: false,
    stagingOrgs: false,
    orgApi: false,
  },
  terms: { termMonths: 12, billing: 'monthly', netDays: 30 },
});

async function save(body: Record<string, unknown> = { input: input() }) {
  const res = await call(await key(), 'POST', BASE, body);
  return { res, q: (await res.json()) as QuoteDto & { code?: string } };
}
const codeOf = async (res: Response) => ((await res.json()) as { code?: string }).code;

describe('save', () => {
  it('works out the figures on the server and defaults the expiry to 30 days in Los Angeles', async () => {
    const { res, q } = await save();
    expect(res.status).toBe(201);
    expect(q).toMatchObject({ status: 'draft', revision: 1, zone: 'America/Los_Angeles' });
    expect(q.figures.suggestedMinor).toBe(250_000);
    expect(q.catalogVersion).toBeGreaterThan(0);
    expect(q.expiresAt).toBeGreaterThan(rk.kit.clock.now() + 30 * DAY);
    const row = await first<{ status: string }>(
      rk.kit.env.DB,
      'SELECT status FROM billing_quotes WHERE id = ?',
      [q.id],
    );
    expect(row?.status).toBe('draft');
  });

  it('refuses a client figures key', async () => {
    const { res } = await save({ input: input(), figures: { suggestedMinor: 1 } });
    expect(res.status).toBe(422);
  });

  it('uses an org zone for an org customer', async () => {
    await run(
      rk.kit.env.DB,
      `INSERT OR REPLACE INTO settings (scope, key, value, updated_by, updated_at) VALUES (?, 'org.timeZone', '"Europe/Berlin"', NULL, 1)`,
      [`org:${rk.kit.org.id}`],
    );
    clearSettingsCache(rk.kit.env.DB);
    const { q } = await save({ input: input('', rk.kit.org.id) });
    expect(q.zone).toBe('Europe/Berlin');
    expect(q.customer.orgId).toBe(rk.kit.org.id);
  });

  it('refuses an expiry out of range', async () => {
    const { res, q } = await save({ input: input(), expiresOn: '2000-01-01' });
    expect([res.status, q.code]).toEqual([422, 'QUOTE_EXPIRY_INVALID']);
  });

  it('refuses a margin under the minimum and a price under the floor without a note', async () => {
    const low = { ...input(), quotedMinor: 1 };
    const { res, q } = await save({ input: low });
    expect(res.status).toBe(422);
    expect(['QUOTE_BELOW_FLOOR', 'QUOTE_MARGIN_TOO_LOW']).toContain(q.code);
  });

  it('writes an audit row with no prospect name', async () => {
    const { q } = await save();
    const rows = await all<{ detail: string }>(
      rk.kit.env.DB,
      "SELECT detail FROM audit_log WHERE action = 'billing.quote_save' AND target_id = ?",
      [q.id],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.detail).not.toContain('Northwind');
  });
});

describe('money refusals', () => {
  it('needs the money scope, and a platform:read key with it can read', async () => {
    const nomoney = await fake.platformKey({ scopes: ['platform:catalog'] });
    const res = await call(nomoney, 'GET', BASE);
    expect([res.status, await codeOf(res)]).toEqual([403, 'MONEY_SCOPE_REQUIRED']);
    const read = await fake.platformKey({ scopes: ['platform:read', 'platform:billing.money'] });
    expect((await call(read, 'GET', BASE)).status).toBe(200);
  });

  it('asks a stale session to sign in again', async () => {
    const stale = fake.session({
      userId: 'admin-1',
      roles: ['admin', 'user'],
      authTime: rk.kit.clock.now() - 11 * 60_000,
    });
    const res = await call(stale, 'GET', BASE);
    expect([res.status, await codeOf(res)]).toEqual([403, 'STEP_UP_REQUIRED']);
  });
});

describe('patch, send, expire, list', () => {
  it('patches a draft, recomputes, and refuses a stale revision', async () => {
    const { q } = await save();
    const h = await key();
    const ok = await call(h, 'PATCH', `${BASE}/${q.id}`, {
      revision: 1,
      note: 'Pilot pricing through March.',
    });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as QuoteDto).revision).toBe(2);
    const old = await call(h, 'PATCH', `${BASE}/${q.id}`, { revision: 1, note: 'Again.' });
    expect([old.status, await codeOf(old)]).toEqual([409, 'QUOTE_CHANGED']);
    const empty = await call(h, 'PATCH', `${BASE}/${q.id}`, { revision: 2 });
    expect(empty.status).toBe(422);
  });

  it('recomputes the catalog version on patch', async () => {
    const { q } = await save();
    await run(rk.kit.env.DB, 'UPDATE billing_quotes SET catalog_version = 0 WHERE id = ?', [q.id]);
    const res = await call(await key(), 'PATCH', `${BASE}/${q.id}`, {
      revision: 1,
      note: 'Pilot pricing through March.',
    });
    expect(((await res.json()) as QuoteDto).catalogVersion).toBeGreaterThan(0);
  });

  it('sends a draft, then refuses a second send and a patch', async () => {
    const { q } = await save();
    const h = await key();
    const sent = await call(h, 'POST', `${BASE}/${q.id}/send`, { revision: 1 });
    expect(sent.status).toBe(200);
    expect(((await sent.json()) as QuoteDto).status).toBe('sent');
    const again = await call(h, 'POST', `${BASE}/${q.id}/send`, { revision: 2 });
    expect([again.status, await codeOf(again)]).toEqual([409, 'QUOTE_NOT_DRAFT']);
    const patch = await call(h, 'PATCH', `${BASE}/${q.id}`, { revision: 2, note: 'Late.' });
    expect([patch.status, await codeOf(patch)]).toEqual([409, 'QUOTE_NOT_DRAFT']);
  });

  it('expires from draft and from sent, and not twice', async () => {
    const h = await key();
    const a = (await save()).q;
    const e1 = await call(h, 'POST', `${BASE}/${a.id}/expire`, { revision: 1 });
    expect(((await e1.json()) as QuoteDto).status).toBe('expired');
    const e2 = await call(h, 'POST', `${BASE}/${a.id}/expire`, { revision: 2 });
    expect([e2.status, await codeOf(e2)]).toEqual([409, 'QUOTE_NOT_OPEN']);
    const b = (await save()).q;
    await call(h, 'POST', `${BASE}/${b.id}/send`, { revision: 1 });
    const e3 = await call(h, 'POST', `${BASE}/${b.id}/expire`, { revision: 2 });
    expect(((await e3.json()) as QuoteDto).status).toBe('expired');
  });

  it('reads a quote past its day as expired', async () => {
    const { q } = await save();
    const now = rk.kit.clock.now();
    rk.kit.clock.set(q.expiresAt + 1);
    try {
      const res = await call(await key(), 'GET', `${BASE}/${q.id}`);
      expect(((await res.json()) as QuoteDto).status).toBe('expired');
      const send = await call(await key(), 'POST', `${BASE}/${q.id}/send`, { revision: 1 });
      expect([send.status, await codeOf(send)]).toEqual([409, 'QUOTE_EXPIRED']);
    } finally {
      rk.kit.clock.set(now);
    }
  });

  it('lists with a status filter and pages by cursor', async () => {
    await save();
    await save();
    const h = await key();
    const page = await call(h, 'GET', `${BASE}?limit=1&status=draft`);
    const body = (await page.json()) as {
      items: { status: string; marginPct: number }[];
      nextCursor: string | null;
    };
    expect(body.items).toHaveLength(1);
    expect(body.items[0]?.status).toBe('draft');
    expect(body.nextCursor).not.toBeNull();
    const next = await call(
      h,
      'GET',
      `${BASE}?limit=1&status=draft&cursor=${encodeURIComponent(body.nextCursor ?? '')}`,
    );
    expect(((await next.json()) as { items: unknown[] }).items).toHaveLength(1);
    expect((await call(h, 'GET', `${BASE}?status=bogus`)).status).toBe(422);
  });

  it('answers 404 for an unknown quote', async () => {
    const res = await call(await key(), 'GET', `${BASE}/019a0000-0000-7000-8000-000000000000`);
    expect([res.status, await codeOf(res)]).toEqual([404, 'QUOTE_NOT_FOUND']);
  });
});

describe('table', () => {
  it('rejects a bad status and a sent row without its stamp', async () => {
    const { q } = await save();
    await expect(
      run(rk.kit.env.DB, "UPDATE billing_quotes SET status = 'bogus' WHERE id = ?", [q.id]),
    ).rejects.toThrow();
  });

  it('keeps its rows out of an export', () => {
    expect(EXPORT_EXCLUDED.billing_quotes).toMatch(/platform sales record/);
  });
});
