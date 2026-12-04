import { beforeAll, describe, expect, it } from 'vitest';
import { fakeAuth, makeTemplate, persistTemplate } from '../../../../test/helpers/index.ts';
import { EVENT_PASS_DEFINITION as FORMATTED } from '../../../shared/catalog/format.ts';
import type { AddonListDto, EventPassDto } from '../../../shared/contracts/billing-purchases.ts';
import { EVENT_PASS_DEFINITION } from '../../../shared/copy/billing.ts';
import { createApp } from '../../app.ts';
import { run } from '../../platform/db.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';

const fake = fakeAuth();
let rk: RetentionKit;
let app: ReturnType<typeof createApp>;
// 10:00 in Los Angeles on 1 January 2030.
const START = Date.UTC(2030, 0, 1, 18);

beforeAll(async () => {
  rk = await retentionKit();
  fake.bindSessions(rk.kit.env.DB, rk.kit.clock);
  fake.bindApiKeys(rk.kit.env, rk.kit.clock);
  app = createApp({ stores: fake.stores, clock: rk.kit.clock });
}, 30_000);

const call = (method: string, path: string, headers: Record<string, string>, body?: unknown) =>
  app.request(
    path,
    {
      method,
      headers: {
        ...headers,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    rk.kit.env,
  );

async function org(plan: string) {
  rk.kit.clock.set(START);
  const o = await rk.org(['org_admin']);
  await run(
    rk.kit.env.DB,
    'UPDATE billing_subscriptions SET plan_id = ?, starts_at = ? WHERE org_id = ?',
    [plan, START - 86_400_000, o.orgId],
  );
  const template = makeTemplate({ orgId: o.orgId, id: `tpl-${o.orgId}` });
  await persistTemplate(rk.kit.fx, template.resolved);
  return {
    orgId: o.orgId,
    userId: o.userId,
    templateId: template.resolved.id,
    headers: fake.session({ userId: o.userId, roles: ['user'], authTime: START }),
    base: `/api/v1/orgs/${o.orgId}/billing`,
  };
}

const create = (o: Awaited<ReturnType<typeof org>>, body: object, key: string) =>
  call('POST', `${o.base}/event-passes`, { ...o.headers, 'idempotency-key': key }, body);
const pass = (o: Awaited<ReturnType<typeof org>>) => ({
  size: 'S',
  templateIds: [o.templateId],
  onSaleFrom: '2030-01-05',
  doorDays: ['2030-01-10', '2030-01-11'],
});

describe('event passes', () => {
  it('shows the one shared definition on every surface', async () => {
    expect(FORMATTED).toBe(EVENT_PASS_DEFINITION);
    const o = await org('starter');
    const body = (await (await call('GET', `${o.base}/addons`, o.headers)).json()) as AddonListDto;
    expect(body.eventPassDefinition).toBe(EVENT_PASS_DEFINITION);
  });

  it('is refused on Stub', async () => {
    const o = await org('free');
    const res = await create(o, pass(o), 'e1');
    expect(res.status).toBe(409);
    expect(((await res.json()) as { code: string }).code).toBe('EVENT_PASS_NOT_SOLD');
  });

  it('is bought once per key, then released with its door days at the end', async () => {
    const o = await org('starter');
    const res = await create(o, pass(o), 'e2');
    expect(res.status).toBe(201);
    const made = (await res.json()) as EventPassDto;
    expect(made).toMatchObject({
      status: 'pending',
      feeMinor: 19900,
      doorDays: ['2030-01-10', '2030-01-11'],
      releasedDoorDays: [],
      attendees: 0,
      emails: 0,
    });
    const again = (await (await create(o, pass(o), 'e2')).json()) as EventPassDto;
    expect(again.id).toBe(made.id);

    rk.kit.clock.set(Date.UTC(2030, 0, 12, 18));
    const later = fake.session({
      userId: o.userId,
      roles: ['user'],
      authTime: Date.UTC(2030, 0, 12, 18),
    });
    const ended = (await (
      await call('GET', `${o.base}/event-passes/${made.id}`, later)
    ).json()) as EventPassDto;
    expect(ended).toMatchObject({
      status: 'ended',
      doorDays: [],
      releasedDoorDays: ['2030-01-10', '2030-01-11'],
    });
  });

  it('refuses more door days than the pass allows', async () => {
    const o = await org('starter');
    const days = Array.from({ length: 11 }, (_, i) => `2030-02-${String(i + 1).padStart(2, '0')}`);
    const res = await create(o, { ...pass(o), onSaleFrom: '2030-01-05', doorDays: days }, 'e3');
    expect(res.status).toBe(422);
  });
});
