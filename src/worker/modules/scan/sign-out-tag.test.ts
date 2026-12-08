import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

const after = vi.hoisted(() => ({
  hook: null as null | (() => Promise<void>),
  before: null as null | (() => Promise<void>),
}));
vi.mock('./occupancy/mark-out.ts', async (original) => {
  const real = await original<typeof import('./occupancy/mark-out.ts')>();
  return {
    ...real,
    markOut: async (...args: Parameters<typeof real.markOut>) => {
      await after.before?.();
      const out = await real.markOut(...args);
      await after.hook?.();
      return out;
    },
  };
});

import { first, run } from '../../platform/db.ts';
import { personInside, station, trackedZone, useKit } from './occupancy/whos-in-test-fixtures.ts';
import { enrolledSunTag, sunCounter, sunKeyset, sunTap } from './sun-test-fixtures.ts';
import { addType, clearTypes } from './tags-policy-test-fixtures.ts';
import { type TagScanFixture, tagScanFixture } from './tags-scan-test-fixtures.ts';
import { key } from './test-kit.ts';

const GUEST = () => ({
  tier: 'guest',
  endsAt: new Date(f.kit.clock.now() + 7_200_000).toISOString(),
});
let f: TagScanFixture;
let tpl: string;
let loaner: string;
beforeAll(async () => {
  f = await tagScanFixture();
  useKit(f.kit);
  tpl = await f.kit.scanTemplate('Visitor', {
    actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in' }],
    tags: { uses: ['member', 'visitor'] },
    access: {
      input: { plan: 'tier', until: 'endsAt' },
      plans: [{ id: 'guest', label: 'Guest', kind: 'guest', zones: [{ zone: '*' }] }],
    },
  } as never);
  loaner = await addType(f, { use: 'visitor', scopes: 'pass' });
});
afterAll(() => clearTypes(f));
// Active staff derive sign-in on for the whole org (D13): a test that needs none clears them.
afterEach(async () => {
  await run(f.kit.env.DB, 'UPDATE scan_staff SET disabled_at = ? WHERE org_id = ?', [
    f.kit.clock.now(),
    f.kit.org.id,
  ]);
});

/** A guest inside a zone, holding a loaner, and a desk that checks the zone. */
async function lent(typeId = loaner) {
  const zone = await trackedZone();
  const pass = await personInside(tpl, 'Leo Park', [`zone:${zone.id}`], {
    at: f.kit.clock.now() - 3_600_000,
    input: GUEST(),
  });
  const desk = await station([tpl], [zone.id]);
  const tag = f.read();
  const res = await f.bind(desk.scanner, {
    card: { code: pass.scanCode ?? '', method: 'camera' },
    typeId,
    tag,
  });
  expect(res.status).toBe(200);
  const { bindingId } = (await res.json()) as { bindingId: string };
  return { zone, pass, desk, tag, bindingId };
}
const post = (desk: { headers: Record<string, string> }, body: Record<string, unknown>) =>
  f.kit.post(desk.headers, '/sign-out', { idempotencyKey: key(), ...body });
const binding = (id: string) =>
  first<{ end_cause: string | null; ended_by_type: string | null; ended_by: string | null }>(
    f.kit.env.DB,
    'SELECT end_cause, ended_by_type, ended_by FROM tag_bindings WHERE id = ?',
    [id],
  );
const lostOf = async (bindingId: string) =>
  first<{ lost_at: number | null; lost_by: string | null }>(
    f.kit.env.DB,
    'SELECT t.lost_at, t.lost_by FROM nfc_tags t JOIN tag_bindings b ON b.tag_id = t.id WHERE b.id = ?',
    [bindingId],
  );

describe('POST /scan/sign-out collects the lent tag', () => {
  it('returned: the binding ends at the desk and the tag is spare', async () => {
    const { pass, desk, bindingId } = await lent();
    const res = await post(desk, { passId: pass.id, tag: 'returned' });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ passId: pass.id, tag: 'returned' });
    expect(await binding(bindingId)).toEqual({
      end_cause: 'visitor_out',
      ended_by_type: 'scanner',
      ended_by: desk.scanner.id,
    });
    expect((await lostOf(bindingId))?.lost_at).toBeNull();
  });

  it('not returned: the tag is reported lost by the desk', async () => {
    const { pass, desk, bindingId } = await lent();
    const res = await post(desk, { passId: pass.id, tag: 'not_returned' });
    expect(await res.json()).toMatchObject({ tag: 'not_returned' });
    expect((await binding(bindingId))?.end_cause).toBe('lost');
    expect(await lostOf(bindingId)).toMatchObject({ lost_by: desk.scanner.id });
  });

  it('none: the tag stays lent', async () => {
    const { pass, desk, bindingId } = await lent();
    const res = await post(desk, { passId: pass.id });
    expect(await res.json()).toMatchObject({ tag: 'none' });
    expect((await binding(bindingId))?.end_cause).toBeNull();
  });

  it('a pass with no loaner answers none', async () => {
    const zone = await trackedZone();
    const pass = await personInside(tpl, 'Mia Stone', [`zone:${zone.id}`], { input: GUEST() });
    const desk = await station([tpl], [zone.id]);
    const res = await post(desk, { passId: pass.id, tag: 'returned' });
    expect(await res.json()).toMatchObject({ tag: 'none' });
  });

  it('a tap collects the tag and signs the person out', async () => {
    const { pass, desk, tag, bindingId, zone } = await lent();
    const res = await post(desk, { read: tag });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ passId: pass.id, tag: 'returned' });
    expect((await binding(bindingId))?.end_cause).toBe('visitor_out');
    const row = await first<{ state: string }>(
      f.kit.env.DB,
      'SELECT state FROM scan_presence WHERE pass_id = ? AND scope = ?',
      [pass.id, `zone:${zone.id}`],
    );
    expect(row?.state).toBe('out');
  });

  it('a tap collects the tag of a person already out', async () => {
    const { desk, tag, bindingId, pass } = await lent();
    expect((await post(desk, { passId: pass.id })).status).toBe(200);
    const res = await post(desk, { read: tag });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ tag: 'returned' });
    expect((await binding(bindingId))?.end_cause).toBe('visitor_out');
  });

  it('a tag that is not lent is 409 TAG_NOT_LENT, an unknown tag is not found', async () => {
    const member = await addType(f, { use: 'member', scopes: 'pass' });
    const { desk, tag } = await lent(member);
    const res = await post(desk, { read: tag });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'TAG_NOT_LENT' });
    const unknown = await post(desk, { read: f.read() });
    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toMatchObject({ code: 'TAG_NOT_FOUND' });
  });

  it('a repeat of the same request changes nothing and answers the same', async () => {
    const { pass, desk, bindingId } = await lent();
    const body = { idempotencyKey: key(), passId: pass.id, tag: 'not_returned' };
    const first1 = await f.kit.post(desk.headers, '/sign-out', body);
    const again = await f.kit.post(desk.headers, '/sign-out', body);
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual(await first1.json());
    expect((await binding(bindingId))?.end_cause).toBe('lost');
  });

  it('a request key used for another pass is refused', async () => {
    const a = await lent();
    const other = await personInside(tpl, 'Ana Kim', [`zone:${a.zone.id}`], { input: GUEST() });
    const body = { idempotencyKey: key(), tag: 'returned' };
    expect(
      (await f.kit.post(a.desk.headers, '/sign-out', { ...body, passId: a.pass.id })).status,
    ).toBe(200);
    const res = await f.kit.post(a.desk.headers, '/sign-out', { ...body, passId: other.id });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'SCAN_KEY_REUSED' });
  });

  it('a door cannot collect, and a body must name the pass or the tag', async () => {
    const { pass, bindingId } = await lent();
    const door = await f.door();
    expect([401, 403]).toContain((await post(door, { passId: pass.id, tag: 'returned' })).status);
    expect((await binding(bindingId))?.end_cause).toBeNull();
    const desk = await f.desk();
    expect((await post(desk, {})).status).toBe(422);
    expect((await post(desk, { passId: pass.id, read: f.read() })).status).toBe(422);
  });
});

/** Binds one more tag of `typeId` to a pass the desk can reach. */
async function lendAnother(
  desk: { scanner: Parameters<TagScanFixture['bind']>[0] },
  pass: { scanCode?: string | null },
  typeId: string,
) {
  const tag = f.read();
  const res = await f.bind(desk.scanner, {
    card: { code: pass.scanCode ?? '', method: 'camera' },
    typeId,
    tag,
  });
  expect(res.status).toBe(200);
  return { tag, bindingId: ((await res.json()) as { bindingId: string }).bindingId };
}

describe('sign-out under its request key', () => {
  it('a tap-first retry answers the first answer and signs out no one else', async () => {
    const a = await lent();
    const body = { idempotencyKey: key(), read: a.tag };
    const one = await f.kit.post(a.desk.headers, '/sign-out', body);
    expect(one.status).toBe(200);
    // The tag goes to the next visitor, who is inside; the late retry must not touch them.
    const next = await personInside(tpl, 'Ana Kim', [`zone:${a.zone.id}`], { input: GUEST() });
    const again = await lendAnother(a.desk, next, loaner);
    const retry = await f.kit.post(a.desk.headers, '/sign-out', body);
    expect(retry.status).toBe(200);
    expect(await retry.json()).toEqual(await one.json());
    expect((await binding(again.bindingId))?.end_cause).toBeNull();
    const row = await first<{ state: string }>(
      f.kit.env.DB,
      'SELECT state FROM scan_presence WHERE pass_id = ? AND scope = ?',
      [next.id, `zone:${a.zone.id}`],
    );
    expect(row?.state).toBe('in');
  });

  it('a retry of a sign-out that only collected a tag answers the same', async () => {
    const a = await lent();
    expect((await post(a.desk, { passId: a.pass.id })).status).toBe(200);
    const body = { idempotencyKey: key(), passId: a.pass.id, tag: 'returned' };
    const one = await f.kit.post(a.desk.headers, '/sign-out', body);
    const retry = await f.kit.post(a.desk.headers, '/sign-out', body);
    const first1 = await one.json();
    expect(first1).toMatchObject({ tag: 'returned', stayMs: null, stillInside: 0 });
    expect(await retry.json()).toEqual(first1);
    expect(retry.status).toBe(200);
  });

  it('the same key with another body is 409 SCAN_KEY_REUSED', async () => {
    const a = await lent();
    const k = key();
    expect(
      (await f.kit.post(a.desk.headers, '/sign-out', { idempotencyKey: k, passId: a.pass.id }))
        .status,
    ).toBe(200);
    const res = await f.kit.post(a.desk.headers, '/sign-out', {
      idempotencyKey: k,
      passId: a.pass.id,
      tag: 'not_returned',
    });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'SCAN_KEY_REUSED' });
    expect((await binding(a.bindingId))?.end_cause).toBeNull();
  });
});

describe('which tags a sign-out collects', () => {
  it('a tap collects only the tapped tag; the pass name collects them all', async () => {
    const two = await addType(f, { use: 'visitor', scopes: 'pass', perPass: 2 });
    const a = await lent(two);
    const second = await lendAnother(a.desk, a.pass, two);
    expect((await post(a.desk, { read: a.tag })).status).toBe(200);
    expect((await binding(a.bindingId))?.end_cause).toBe('visitor_out');
    expect((await binding(second.bindingId))?.end_cause).toBeNull();
    const rest = await post(a.desk, { passId: a.pass.id, tag: 'returned' });
    expect(rest.status).toBe(200);
    expect((await binding(second.bindingId))?.end_cause).toBe('visitor_out');
  });

  it('a non-loaner tag on the pass is left alone', async () => {
    const member = await addType(f, { use: 'member', scopes: 'pass', perPass: 2 });
    const a = await lent();
    const kept = await lendAnother(a.desk, a.pass, member);
    const res = await post(a.desk, { passId: a.pass.id, tag: 'not_returned' });
    expect(await res.json()).toMatchObject({ tag: 'not_returned' });
    expect((await binding(kept.bindingId))?.end_cause).toBeNull();
  });

  it('a tap cannot report the tag lost', async () => {
    const a = await lent();
    expect((await post(a.desk, { read: a.tag, tag: 'not_returned' })).status).toBe(422);
    expect((await binding(a.bindingId))?.end_cause).toBeNull();
  });

  it('not returned is audited as a lost report with the binding', async () => {
    const a = await lent();
    await post(a.desk, { passId: a.pass.id, tag: 'not_returned' });
    const row = await first<{ action: string; actor_id: string; detail: string }>(
      f.kit.env.DB,
      "SELECT action, actor_id, detail FROM audit_log WHERE action = 'tag.lost' ORDER BY id DESC LIMIT 1",
    );
    expect(row?.actor_id).toBe(a.desk.scanner.id);
    expect(JSON.parse(row?.detail ?? '{}')).toMatchObject({
      bindingId: a.bindingId,
      cause: 'lost',
    });
  });

  it('a staff member signed in at the desk is the one who collected', async () => {
    const zone = await trackedZone();
    const pass = await personInside(tpl, 'Leo Park', [`zone:${zone.id}`], { input: GUEST() });
    const desk = await station([tpl], [zone.id], { signedIn: true });
    const { bindingId } = await lendAnother(desk, pass, loaner);
    expect((await post(desk, { passId: pass.id, tag: 'returned' })).status).toBe(200);
    expect(await binding(bindingId)).toMatchObject({ ended_by_type: 'staff' });
  });
});

describe('a tap at commit', () => {
  it('a Secure tap uses the tag counter up, so the same read is refused', async () => {
    const zone = await trackedZone();
    const pass = await personInside(tpl, 'Leo Park', [`zone:${zone.id}`], { input: GUEST() });
    const desk = await station([tpl], [zone.id]);
    const keyset = await sunKeyset(f.kit, f.kit.org.id);
    const secure = await addType(f, { use: 'visitor', scopes: 'pass', system: 'sun' });
    const { tagId, bindingId } = await enrolledSunTag(f.kit, keyset, '04aabbccddee77', pass, 5);
    await run(f.kit.env.DB, 'UPDATE nfc_tags SET type_id = ? WHERE id = ?', [secure, tagId]);
    const read = await sunTap(keyset, '04aabbccddee77', 6);
    const res = await post(desk, { read });
    expect(res.status).toBe(200);
    expect((await binding(bindingId))?.end_cause).toBe('visitor_out');
    expect(await sunCounter(f.kit, tagId)).toBe(6);
    const replay = await post(desk, { read });
    expect(replay.status).not.toBe(200);
    expect(await replay.json()).toMatchObject({ code: 'TAG_CHECK_FAILED' });
  });

  it('a binding re-typed after the read is not ended as a loaner', async () => {
    const member = await addType(f, { use: 'member', scopes: 'pass' });
    const a = await lent();
    after.hook = async () => {
      await run(
        f.kit.env.DB,
        'UPDATE nfc_tags SET type_id = ? WHERE id = (SELECT tag_id FROM tag_bindings WHERE id = ?)',
        [member, a.bindingId],
      );
    };
    try {
      const res = await post(a.desk, { read: a.tag });
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ code: 'TAG_NOT_LENT' });
    } finally {
      after.hook = null;
    }
    expect((await binding(a.bindingId))?.end_cause).not.toBe('visitor_out');
  });

  it('a paused scanning session cannot sign anyone out', async () => {
    const a = await lent();
    await run(f.kit.env.DB, "UPDATE scanning_sessions SET status = 'paused' WHERE id = ?", [
      a.desk.sessionId,
    ]);
    const res = await post(a.desk, { passId: a.pass.id, tag: 'returned' });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: 'SCANNING_SESSION_PAUSED' });
    expect((await binding(a.bindingId))?.end_cause).toBeNull();
  });
});

describe('edge answers', () => {
  it('a person past their stay but not swept out is already out: 409 NOT_INSIDE', async () => {
    const zone = await trackedZone();
    const pass = await personInside(tpl, 'Leo Park', [`zone:${zone.id}`], {
      input: GUEST(),
      dueAt: f.kit.clock.now() - 1000,
    });
    const desk = await station([tpl], [zone.id]);
    const res = await post(desk, { passId: pass.id });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'NOT_INSIDE' });
  });

  it('a Secure counter used between the read and the commit is TAG_CHECK_FAILED', async () => {
    const zone = await trackedZone();
    const pass = await personInside(tpl, 'Leo Park', [`zone:${zone.id}`], { input: GUEST() });
    const desk = await station([tpl], [zone.id]);
    const keyset = await sunKeyset(f.kit, f.kit.org.id);
    const secure = await addType(f, { use: 'visitor', scopes: 'pass', system: 'sun' });
    const uid = '04aabbccddee88';
    const { tagId, bindingId } = await enrolledSunTag(f.kit, keyset, uid, pass, 5);
    await run(f.kit.env.DB, 'UPDATE nfc_tags SET type_id = ? WHERE id = ?', [secure, tagId]);
    after.hook = async () => {
      await run(f.kit.env.DB, 'UPDATE nfc_tag_sun SET ctr = 50 WHERE tag_id = ?', [tagId]);
    };
    try {
      const res = await post(desk, { read: await sunTap(keyset, uid, 6) });
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ code: 'TAG_CHECK_FAILED' });
    } finally {
      after.hook = null;
    }
    expect((await binding(bindingId))?.end_cause).toBeNull();
  });

  it('a pause before the mark-out leaves the person in and the tag lent', async () => {
    const a = await lent();
    after.before = async () => {
      await run(f.kit.env.DB, "UPDATE scanning_sessions SET status = 'paused' WHERE id = ?", [
        a.desk.sessionId,
      ]);
    };
    try {
      const res = await post(a.desk, { passId: a.pass.id, tag: 'returned' });
      expect(res.status).toBe(409);
    } finally {
      after.before = null;
    }
    expect((await binding(a.bindingId))?.end_cause).toBeNull();
    const row = await first<{ state: string }>(
      f.kit.env.DB,
      'SELECT state FROM scan_presence WHERE pass_id = ? AND scope = ?',
      [a.pass.id, `zone:${a.zone.id}`],
    );
    expect(row?.state).toBe('in');
  });
});
