import { fakeAuth } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';
import { periodOf } from '../usage/periods.ts';
import { billableOrg, dueAfter, seedUsage, statementsOf } from './close-test-fixtures.ts';
import { closeOne } from './service-close.ts';

export const ZONE = 'America/Los_Angeles';
export const fake = fakeAuth();
export interface Kit {
  rk: RetentionKit;
  app: ReturnType<typeof createApp>;
}

export async function kit(): Promise<Kit> {
  const rk = await retentionKit();
  fake.bindSessions(rk.kit.env.DB, rk.kit.clock);
  fake.bindApiKeys(rk.kit.env, rk.kit.clock);
  return { rk, app: createApp({ stores: fake.stores, clock: rk.kit.clock }) };
}

let months = 0;
/** An org with one closed (rated) period statement for Northwind Climbing; `creditMinor` is held against it. */
export async function ratedStatement(k: Kit, creditMinor = 0) {
  const month = `2028-${String((months++ % 12) + 1).padStart(2, '0')}`;
  const orgId = await billableOrg(k.rk, periodOf(month, ZONE).startMs);
  const [p] = await seedUsage(k.rk, orgId, ZONE, month, 1, { emails: 20000 });
  if (creditMinor)
    await run(
      k.rk.kit.env.DB,
      `INSERT INTO billing_credits (id, org_id, amount_minor, remaining_minor, reason, note, idempotency_key, created_by_kind, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'goodwill', 'n', ?, 'user', 'u', 0, 0)`,
      [`cr-${orgId}`, orgId, creditMinor, creditMinor, `k-${orgId}`],
    );
  k.rk.kit.clock.set(dueAfter(p as NonNullable<typeof p>));
  await closeOne(jobCtxOf(k.rk.kit), orgId);
  const [s] = await statementsOf(k.rk, orgId);
  return { orgId, sid: s?.id ?? '', period: p as NonNullable<typeof p> };
}

let n = 0;
export const root = async (k: Kit) => {
  const r = await k.rk.platform();
  return fake.session({
    userId: r.userId,
    roles: ['admin', 'user'],
    authTime: k.rk.kit.clock.now(),
  });
};
export const post = (
  k: Kit,
  url: string,
  headers: Record<string, string>,
  body: unknown,
  key: string | null = `s-${++n}`,
) =>
  k.app.request(
    url,
    {
      method: 'POST',
      headers: {
        ...headers,
        'content-type': 'application/json',
        ...(key ? { 'idempotency-key': key } : {}),
      },
      body: JSON.stringify(body),
    },
    k.rk.kit.env,
  );
export const get = (k: Kit, url: string, headers: Record<string, string>) =>
  k.app.request(url, { headers }, k.rk.kit.env);
export const sUrl = (sid: string, action = '') =>
  `/api/v1/platform/billing/statements/${sid}${action}`;
