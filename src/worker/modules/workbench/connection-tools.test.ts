import { beforeEach, describe, expect, it } from 'vitest';
import { makeTemplate } from '../../../../test/helpers/index.ts';
import { all, first, run } from '../../platform/db.ts';
import { NotFoundError } from '../../platform/errors.ts';
import { seedOps } from '../connections/ops-test-fixtures.ts';
import { createDemo, type Kit, linkedPass, makeKit } from '../connections/test-kit.ts';
import { approveAppleRelease } from '../passes/apple-release-test-fixtures.ts';
import {
  connectionLinks,
  connectionOps,
  replayDelivery,
  retryOp,
  sendSample,
  toolConnections,
} from './connection-tools.ts';
import { runOAuthMock } from './connection-tools-oauth.ts';

let kit: Kit;
beforeEach(async () => {
  kit = await makeKit();
  const template = makeTemplate({ id: kit.templateId, orgId: kit.org.id });
  const release = await approveAppleRelease(
    { ctx: kit.sctx, fx: kit, registry: template.registry },
    { orgId: kit.org.id, templateId: kit.templateId, version: template.resolved.version },
  );
  kit.seams.release = { id: release.id, generation: release.generation, version: release.version };
});

async function pushConnection() {
  const dto = await createDemo(kit, {
    connectorType: 'webhook-push',
    name: 'Orders',
    config: {},
    mode: 'webhook',
  } as never);
  return dto.id;
}

const body = JSON.stringify({ id: 'evt-1', records: [{ ref: 'm-001', record: { n: 'A' } }] });
const events = (id: string) =>
  all<{ event_id: string }>(
    kit.env.DB,
    'SELECT event_id FROM webhook_events WHERE connection_id = ?',
    [id],
  );

describe('connection tools on stored connections', () => {
  it('lists the org connections and what each supports', async () => {
    const hook = await pushConnection();
    const demo = await createDemo(kit, { name: 'Poller' });
    const items = await toolConnections(kit.sctx, kit.org.id);
    expect(items.find((c) => c.id === hook)).toMatchObject({ name: 'Orders', webhook: true });
    expect(items.find((c) => c.id === demo.id)).toMatchObject({ webhook: false, oauth: false });
    expect(await toolConnections(kit.sctx, 'other-org')).toEqual([]);
  });

  it('delivers a signed sample through the real ingest and shows the real refusal for a bad one', async () => {
    const id = await pushConnection();
    const ok = await sendSample(kit.sctx, kit.org.id, {
      connection: id,
      event: 'orders/paid',
      payload: body,
      sign: true,
    });
    expect(ok).toMatchObject({ accepted: true, status: 202, code: null, signed: true });
    expect((await events(id)).map((e) => e.event_id)).toEqual(['evt-1']);

    const bad = await sendSample(kit.sctx, kit.org.id, {
      connection: id,
      event: 'orders/paid',
      payload: JSON.stringify({ id: 'evt-2', records: [] }),
      sign: false,
    });
    expect(bad).toMatchObject({ accepted: false, status: 401, code: 'WEBHOOK_SIGNATURE' });
    expect(bad.message).toBeTruthy();
    expect((await events(id)).map((e) => e.event_id)).toEqual(['evt-1']);

    const again = await replayDelivery(kit.sctx, kit.org.id, {
      connection: id,
      event: 'orders/paid',
      payload: body,
    });
    expect(again).toMatchObject({ accepted: true, status: 202 });
  });

  it('refuses a connection of another organization and one without webhooks', async () => {
    const id = await pushConnection();
    const demo = await createDemo(kit, { name: 'Poller' });
    const input = { event: 'e', payload: '{}', sign: true };
    await expect(
      sendSample(kit.sctx, 'other-org', { connection: id, ...input }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      sendSample(kit.sctx, kit.org.id, { connection: demo.id, ...input }),
    ).rejects.toMatchObject({ code: 'NO_WEBHOOK' });
    await expect(
      sendSample(kit.sctx, kit.org.id, { connection: id, ...input, payload: 'nope' }),
    ).rejects.toMatchObject({ code: 'WEBHOOK_PAYLOAD' });
  });

  it('reads the real links and ops, and retries a dead op with the admin audit', async () => {
    const conn = await createDemo(kit);
    const pass = await linkedPass(kit, conn.id, 'ref-1');
    await seedOps(kit, conn.id, 2);
    const links = await connectionLinks(kit.sctx, kit.org.id, conn.id);
    expect(links.map((l) => l.localId)).toContain(pass.id);

    const before = await connectionOps(kit.sctx, kit.org.id, conn.id);
    expect(before).toHaveLength(2);
    const dead = before[0];
    if (!dead) throw new Error('no op');
    await run(
      kit.env.DB,
      "UPDATE connection_ops SET state = 'dead', attempts = 9, last_error_code = 'AUTH' WHERE id = ?",
      [dead.id],
    );
    expect((await connectionOps(kit.sctx, kit.org.id, conn.id))[0]).toMatchObject({
      id: dead.id,
      state: 'dead',
      lastErrorCode: 'AUTH',
    });

    const revived = await retryOp(kit.sctx, kit.actor, kit.org.id, conn.id, dead.id);
    expect(revived.state).toBe('pending');
    const audit = await first(
      kit.env.DB,
      "SELECT 1 AS n FROM audit_log WHERE action = 'connection.op_retry' AND target_id = ?",
      [conn.id],
    );
    expect(audit).toBeTruthy();
    await expect(
      retryOp(kit.sctx, kit.actor, 'other-org', conn.id, dead.id),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(connectionOps(kit.sctx, 'other-org', conn.id)).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it('answers each OAuth outcome on the mock', () => {
    const states = {
      grant: 'connected',
      refuse: 'refused',
      expire: 'expired',
      slow: 'connected',
      error: 'failed',
    } as const;
    for (const [outcome, state] of Object.entries(states))
      expect(runOAuthMock(kit.sctx, outcome as keyof typeof states).state).toBe(state);
  });
});
