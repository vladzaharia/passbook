import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { first, run } from '../../platform/db.ts';
import { entitlementsOf } from '../../platform/entitlements.ts';
import { onEntitlementsChanged } from '../channels/entitlement-apply.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { auditOf, BASE, GOOD } from '../webhooks/api-test-fixtures.ts';
import { deliverNow, deliveryOf } from '../webhooks/deliver-test-fixtures.ts';
import { deleteGoneEndpoint } from '../webhooks/repo-delivery-state.ts';
import {
  connection,
  HOOKS,
  hookRow,
  mintKey,
  setupWorld,
  subscribe,
  type World,
} from './hooks-test-fixtures.ts';
import { handleZapierPlan } from './jobs.ts';
import { disableOwnedForPlan } from './repo-plan.ts';

let w: World;
let admin: Record<string, string>;
let key: Record<string, string>;
let keyId: string;
let connectionId: string;
let original = 'legacy';

const db = () => w.api.rig.db;

async function changePlan(preset: string) {
  const ctx = w.api.rig.ctx;
  const before = await entitlementsOf(ctx, w.orgId);
  const revision = await setPlan(preset);
  const sent = w.api.rig.kit.queue.sent as { kind: string; orgId?: string }[];
  const from = sent.length;
  await onEntitlementsChanged(
    ctx,
    w.orgId,
    before,
    await entitlementsOf(ctx, w.orgId),
    'test',
    revision,
  );
  // The hook only queues the job; run it as the queue consumer would.
  const jobs = sent.slice(from).filter((m) => m.kind === 'zapier.plan');
  expect(jobs).toEqual([{ kind: 'zapier.plan', orgId: w.orgId, revision }]);
  await handleZapierPlan(
    { kind: 'zapier.plan', orgId: w.orgId, revision },
    jobCtxOf(w.api.rig.kit),
  );
}

/** Moves the org to a plan the way a save does: the entitlement revision goes up. Returns it. */
async function setPlan(preset: string): Promise<number> {
  await run(
    db(),
    'UPDATE org_entitlements SET preset = ?, revision = revision + 1 WHERE org_id = ?',
    [preset, w.orgId],
  );
  await run(db(), "DELETE FROM org_entitlement_overrides WHERE org_id = ? AND key = 'connectors'", [
    w.orgId,
  ]);
  const row = await first<{ revision: number }>(
    db(),
    'SELECT revision FROM org_entitlements WHERE org_id = ?',
    [w.orgId],
  );
  return row?.revision ?? 0;
}

beforeAll(async () => {
  w = await setupWorld();
  original =
    (
      await first<{ preset: string }>(
        db(),
        'SELECT preset FROM org_entitlements WHERE org_id = ?',
        [w.orgId],
      )
    )?.preset ?? original;
});
afterAll(() => w.net.restore());
afterEach(() => setPlan(original));
beforeEach(async () => {
  await run(db(), 'DELETE FROM webhook_endpoints');
  w.net.calls.length = 0;
  w.net.respond = () => new Response('ok', { status: 200 });
  admin = await w.api.member(['org_admin']);
  connectionId = await connection(w.api, w.orgId);
  const minted = await mintKey(w.api, connectionId, admin);
  key = minted.headers;
  keyId = minted.id;
});

describe('a receiver that answers 410', () => {
  it('deletes an owned hook and audits it; a 500 keeps it', async () => {
    const gone = (await subscribe(w.api, key, 1)).json.id as string;
    const broken = (await subscribe(w.api, key, 2)).json.id as string;
    await w.api.rig.kit.pass();
    w.net.respond = (call) => new Response('', { status: call.url.endsWith('/n1/') ? 410 : 500 });
    await deliverNow(w.api.rig, gone);
    await deliverNow(w.api.rig, broken);

    expect(await hookRow(db(), gone)).toBeNull();
    const audits = (await auditOf(db(), 'webhook.endpoint_gone')).filter(
      (a) => a.target_id === gone,
    );
    expect(audits).toHaveLength(1);
    expect(audits[0]?.detail).not.toContain('/hooks/standard');
    expect(await hookRow(db(), broken)).toMatchObject({ status: 'active' });
    expect(await deliveryOf(db(), broken)).toMatchObject({ last_status: 500 });
  });

  it('does not delete an endpoint no connection owns', async () => {
    const made = await w.api.call('POST', BASE, { orgId: w.orgId, ...GOOD }, admin);
    expect(made.status).toBe(201);
    await w.api.rig.kit.pass();
    w.net.respond = () => new Response('', { status: 410 });
    await deliverNow(w.api.rig, made.json.endpoint.id);
    expect(await hookRow(db(), made.json.endpoint.id)).toMatchObject({ owner_connection_id: null });
    expect(
      (await auditOf(db(), 'webhook.endpoint_gone')).filter(
        (a) => a.target_id === made.json.endpoint.id,
      ),
    ).toHaveLength(0);
  });
});

describe('Test and Live', () => {
  it('a Test key cannot read, delete or deliver as a Live hook, and the reverse', async () => {
    const testAdmin = await w.api.member(['org_admin'], { mode: 'test' });
    const testKey = (await mintKey(w.api, connectionId, testAdmin)).headers;
    const live = (await subscribe(w.api, key, 1)).json.id as string;
    const test = await subscribe(w.api, testKey, 2);
    expect(test.status).toBe(201);
    expect(await hookRow(db(), test.json.id)).toMatchObject({ mode: 'test' });

    expect((await w.api.call('DELETE', `${HOOKS}/${live}`, undefined, testKey)).status).toBe(204);
    expect(await hookRow(db(), live)).toMatchObject({ status: 'active', mode: 'live' });
    expect((await w.api.call('DELETE', `${HOOKS}/${test.json.id}`, undefined, key)).status).toBe(
      204,
    );
    expect(await hookRow(db(), test.json.id)).toMatchObject({ status: 'active', mode: 'test' });
    const me = await w.api.call('GET', '/api/v1/zapier/me', undefined, testKey);
    expect(me.json).toMatchObject({ mode: 'test' });
  });
});

describe('the plan', () => {
  it('a downgrade disables Live owned hooks with reason plan and cancels their deliveries; Test stays', async () => {
    const testAdmin = await w.api.member(['org_admin'], { mode: 'test' });
    const testKey = (await mintKey(w.api, connectionId, testAdmin)).headers;
    const live = (await subscribe(w.api, key, 1)).json.id as string;
    const test = (await subscribe(w.api, testKey, 2)).json.id as string;
    await w.api.rig.kit.pass();

    await changePlan('trial');

    expect(await hookRow(db(), live)).toMatchObject({
      status: 'disabled',
      disabled_reason: 'plan',
    });
    expect(await hookRow(db(), test)).toMatchObject({ status: 'active', disabled_reason: null });
    expect(await deliveryOf(db(), live)).toMatchObject({ state: 'cancelled', last_error: 'PLAN' });
    expect(
      (await auditOf(db(), 'zapier.hooks_disabled')).filter((a) => a.target_id === w.orgId),
    ).not.toHaveLength(0);
    const again = await subscribe(w.api, key, 3);
    expect(again.status).toBe(403);
  });

  it('an upgrade resumes only the hooks the plan disabled, and only with an open Live key', async () => {
    const byPlan = (await subscribe(w.api, key, 1)).json.id as string;
    const byRevoke = (await subscribe(w.api, key, 2)).json.id as string;
    await run(
      db(),
      "UPDATE webhook_endpoints SET status = 'disabled', disabled_at = 1, disabled_reason = 'revoked' WHERE id = ?",
      [byRevoke],
    );
    await changePlan('trial');
    expect(await hookRow(db(), byPlan)).toMatchObject({ disabled_reason: 'plan' });
    expect(await hookRow(db(), byRevoke)).toMatchObject({ disabled_reason: 'revoked' });

    await changePlan(original);
    expect(await hookRow(db(), byPlan)).toMatchObject({ status: 'active', disabled_reason: null });
    expect(await hookRow(db(), byRevoke)).toMatchObject({
      status: 'disabled',
      disabled_reason: 'revoked',
    });
  });

  it('does not resume a plan-disabled hook whose connection has no open key', async () => {
    const id = (await subscribe(w.api, key, 1)).json.id as string;
    await changePlan('trial');
    const revoke = await w.api.call(
      'DELETE',
      `/api/v1/api-keys/${keyId}?orgId=${w.orgId}`,
      undefined,
      admin,
    );
    expect(revoke.status).toBe(200);
    await changePlan(original);
    expect(await hookRow(db(), id)).toMatchObject({ status: 'disabled' });
  });

  it('skips a plan job older than the org revision: a late job leaves the newer plan alone', async () => {
    const id = (await subscribe(w.api, key, 1)).json.id as string;
    await changePlan('trial');
    expect(await hookRow(db(), id)).toMatchObject({ status: 'disabled', disabled_reason: 'plan' });
    const stale = await first<{ revision: number }>(
      db(),
      'SELECT revision FROM org_entitlements WHERE org_id = ?',
      [w.orgId],
    );
    // The plan is back (a newer revision) but its job has not run yet; the older job arrives first.
    const current = await setPlan(original);
    const jobCtx = jobCtxOf(w.api.rig.kit);
    await handleZapierPlan(
      { kind: 'zapier.plan', orgId: w.orgId, revision: stale?.revision ?? 0 },
      jobCtx,
    );
    expect(await hookRow(db(), id)).toMatchObject({ status: 'disabled', disabled_reason: 'plan' });
    await handleZapierPlan({ kind: 'zapier.plan', orgId: w.orgId, revision: current }, jobCtx);
    expect(await hookRow(db(), id)).toMatchObject({ status: 'active', disabled_reason: null });
  });

  it('a plan job older than the org revision does not disable either', async () => {
    const id = (await subscribe(w.api, key, 1)).json.id as string;
    const jobCtx = jobCtxOf(w.api.rig.kit);
    const older = (await setPlan('trial')) - 1;
    await setPlan(original);
    expect(await disableOwnedForPlan(jobCtx, w.orgId, w.api.rig.kit.clock.now(), older)).toBe(0);
    expect(await hookRow(db(), id)).toMatchObject({ status: 'active', disabled_reason: null });
  });

  it('writes no gone audit row when the endpoint was already deleted', async () => {
    const before = (await auditOf(db(), 'webhook.endpoint_gone')).length;
    const url = 'https://hooks.zapier.com/hooks/standard/4242/gone/';
    const removed = await deleteGoneEndpoint(
      db(),
      { id: 'already-deleted', orgId: w.orgId, mode: 'live', url },
      w.api.rig.kit.clock.now(),
    );
    expect(removed).toBe(false);
    expect(await auditOf(db(), 'webhook.endpoint_gone')).toHaveLength(before);
  });

  it('cancels at delivery time when the plan changed without the hook running', async () => {
    const id = (await subscribe(w.api, key, 1)).json.id as string;
    await w.api.rig.kit.pass();
    await setPlan('trial');
    await deliverNow(w.api.rig, id);
    expect(w.net.calls).toHaveLength(0);
    expect(await deliveryOf(db(), id)).toMatchObject({ state: 'cancelled', last_error: 'PLAN' });
  });

  it('refuses a subscription on a plan without the connector', async () => {
    await setPlan('trial');
    await expectProblem(await subscribe(w.api, key, 1), 403, 'FEATURE_NOT_INCLUDED');
  });
});
