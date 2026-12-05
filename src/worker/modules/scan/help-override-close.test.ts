import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { first, run } from '../../platform/db.ts';
import {
  bk,
  fixture,
  opened,
  rowOf,
  setupOverrides,
  templateId,
} from './override-test-fixtures.ts';
import { key } from './test-kit.ts';

const rings: { state?: string }[] = [];
vi.mock('./live.ts', async (orig) => {
  const mod = await orig<typeof import('./live.ts')>();
  return {
    ...mod,
    scanHub: (...args: Parameters<typeof mod.scanHub>) => {
      const hub = mod.scanHub(...args);
      return new Proxy(hub, {
        get(target, prop, recv) {
          if (prop !== 'toDevice') return Reflect.get(target, prop, recv);
          return (to: unknown, msg: { help?: { state?: string } }, ...rest: unknown[]) => {
            if (msg.help) rings.push(msg.help);
            return (target.toDevice as (...a: unknown[]) => unknown)(to, msg, ...rest);
          };
        },
      });
    },
  };
});

beforeAll(setupOverrides);
beforeEach(() => {
  rings.length = 0;
});

type Fx = Awaited<ReturnType<typeof fixture>>;

/** The fixture's device joins a session, so it can raise a networked request. */
async function inSession(f: Fx) {
  const { db } = bk;
  const sessionId = bk.kit.fx.ids.id();
  await run(
    db,
    `INSERT INTO scanning_sessions (id,org_id,mode,name,status,accepts,settings,time_zone,created_at,updated_at)
     SELECT ?,org_id,mode,name,'active',?,settings,time_zone,created_at,updated_at FROM scanners WHERE id=?`,
    [sessionId, JSON.stringify({ templateIds: [templateId] }), f.device.id],
  );
  await run(
    db,
    `INSERT INTO scanning_devices (scanner_id,session_id,org_id,mode,surface,effective_surface,overrides)
     SELECT id,?,org_id,mode,'phone','phone','{}' FROM scanners WHERE id=?`,
    [sessionId, f.device.id],
  );
}

const helpRow = (id: string) =>
  first<{ state: string; resolved_by: string | null }>(
    bk.db,
    'SELECT state, resolved_by FROM scan_help_requests WHERE id = ?',
    [id],
  );

async function raiseAct(f: Fx) {
  const res = await bk.kit.post(f.device.headers, '/help', {
    kind: 'approval',
    topic: 'act',
    act: f.act,
    idempotencyKey: key(),
  });
  expect(res.status, await res.clone().text()).toBe(200);
  return ((await res.json()) as { request: { id: string } }).request.id;
}

async function grantedOverride(f: Fx) {
  const o = await opened(f);
  const res = await f.confirm(o.challenge, await f.tap());
  expect(res.status, await res.clone().text()).toBe(200);
  return o.challenge;
}

describe('a real spent override closes the networked request', () => {
  it('an act that spends the override closes it as handled and a replay does not ring again', async () => {
    const f = await fixture();
    await inSession(f);
    const helpId = await raiseAct(f);
    const overrideId = await grantedOverride(f);
    expect((await helpRow(helpId))?.state).toBe('open');
    rings.length = 0;
    const same = { ...f.act, idempotencyKey: key(), approval: { overrideId } };
    const res = await bk.kit.post(f.device.headers, '/actions', same);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await rowOf(overrideId)).toMatchObject({ state: 'used' });
    expect(await helpRow(helpId)).toEqual({ state: 'handled', resolved_by: 'requester' });
    expect(rings.filter((r) => r.state === 'handled')).toHaveLength(1);
    const rung = rings.length;
    const retry = await bk.kit.post(f.device.headers, '/actions', same);
    expect(retry.status, await retry.clone().text()).toBe(200);
    expect(rings).toHaveLength(rung);
  });

  it('a spent override also expires an approved, unused grant for the same request', async () => {
    const f = await fixture();
    await inSession(f);
    const helpId = await raiseAct(f);
    await run(
      bk.db,
      "UPDATE scan_help_requests SET state = 'approved', grant_expires_at = ? WHERE id = ?",
      [bk.kit.clock.now() + 60_000, helpId],
    );
    const overrideId = await grantedOverride(f);
    const res = await bk.kit.post(f.device.headers, '/actions', {
      ...f.act,
      idempotencyKey: key(),
      approval: { overrideId },
    });
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await helpRow(helpId))?.state).toBe('expired');
  });

  it('an undo that spends the override closes the request for it', async () => {
    const f = await fixture();
    const first1 = await grantedOverride(f);
    const done = await bk.kit.post(f.device.headers, '/actions', {
      ...f.act,
      idempotencyKey: key(),
      approval: { overrideId: first1 },
    });
    expect(done.status, await done.clone().text()).toBe(200);
    const scan = await first<{ id: string }>(
      bk.db,
      "SELECT id FROM scans WHERE scanner_id = ? AND state = 'done' ORDER BY rowid DESC",
      [f.device.id],
    );
    const scanId = scan?.id ?? '';
    // Someone else's scan: undoing it needs an approval.
    await run(bk.db, "UPDATE scans SET staff_id = ?, actor_key = 'other-actor' WHERE id = ?", [
      f.approver.id,
      scanId,
    ]);
    await inSession(f);
    const raised = await bk.kit.post(f.device.headers, '/help', {
      kind: 'approval',
      topic: 'undo',
      undo: { scanId },
      idempotencyKey: key(),
    });
    expect(raised.status, await raised.clone().text()).toBe(200);
    const helpId = ((await raised.json()) as { request: { id: string } }).request.id;
    const start = await bk.kit.post(f.device.headers, '/approvals/override', {
      kind: 'undo',
      scanId,
      request: { idempotencyKey: key() },
    });
    expect(start.status, await start.clone().text()).toBe(200);
    const challenge = ((await start.json()) as { challenge: string }).challenge;
    const ok = await f.confirm(challenge, await f.tap());
    expect(ok.status, await ok.clone().text()).toBe(200);
    const undone = await bk.kit.post(f.device.headers, `/scans/${scanId}/undo`, {
      idempotencyKey: key(),
      approval: { overrideId: challenge },
    });
    expect(undone.status, await undone.clone().text()).toBe(200);
    expect(await helpRow(helpId)).toEqual({ state: 'handled', resolved_by: 'requester' });
  });
});
