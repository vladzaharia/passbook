import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { TEST_NOW } from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { pairKiosk } from '../kiosk/lookup-test-fixtures.ts';
import { scanCodeDigest } from '../passes/scan-code-at-rest.ts';
import { quadCodeOfPass } from '../quad-codes/service.ts';
import { kit, setupActionFixture } from './act-test-fixtures.ts';
import {
  hashOf,
  LIST,
  type RosterBody,
  rosterOf,
  ticketTemplate,
} from './offline-test-fixtures.ts';
import { seedRolling } from './rolling-test-fixtures.ts';

beforeAll(setupActionFixture);
afterEach(() => kit.clock.set(TEST_NOW));

type Entry = RosterBody['entries'][number] & { q?: string };
type Body = RosterBody & { quadKey?: string };

const hex = (b: ArrayBuffer) =>
  [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');

async function tagOf(quadKey: string, quad: string) {
  const raw = Uint8Array.from(atob(quadKey.replace(/-/g, '+').replace(/_/g, '/')), (c) =>
    c.charCodeAt(0),
  );
  const key = await crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ]);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(quad));
  return hex(sig).slice(0, 6);
}

async function quadOf(passId: string) {
  const text = await quadCodeOfPass(kit.ctx, {
    id: passId,
    orgId: kit.org.id,
    mode: 'live',
    scanCodeDigest: await scanCodeDigest(await kit.codeOf(passId)),
  });
  if (!text) throw new Error('no quad');
  return text;
}

describe('the offline roster quad tags', () => {
  it('tags the scan-code entry of a static pass with the keyed hash of its quad', async () => {
    const tpl = await ticketTemplate();
    const pass = await kit.scanPass(tpl);
    const door = await kit.scanner({ templateIds: [tpl], settings: LIST });
    const body = (await rosterOf(door.headers)) as Body;
    expect(body.quadKey).toBeTruthy();
    const quad = await quadOf(pass.id);
    const scanHash = await hashOf(pass.scanCode ?? '');
    const mine = body.entries.find((e) => e.h === scanHash) as Entry;
    expect(mine.q).toMatch(/^[0-9a-f]{6}$/);
    expect(mine.q).toBe(await tagOf(body.quadKey ?? '', quad.replace(/\s/g, '')));
    expect(JSON.stringify(body)).not.toContain('"n"');
  });

  it('gives no tag to a guest pass or a rolling pass, even with a live pass row', async () => {
    const tpl = await ticketTemplate();
    const guest = await kit.scanPass(tpl);
    const rolling = await kit.scanPass(tpl);
    const plain = await kit.scanPass(tpl);
    await run(
      kit.env.DB,
      "INSERT INTO pass_quad_codes (id, org_id, mode, source, pass_id, quad_ref, key_version, created_at) VALUES (?, ?, 'live', 'guest', ?, ?, 1, 1)",
      [`guest-${guest.id}`, kit.org.id, guest.id, `ref-${guest.id}`],
    );
    await seedRolling(kit, rolling);
    // Both passes keep a live pass-source row; the roster still holds no tag for either.
    const live = await kit.env.DB.prepare(
      "SELECT pass_id FROM pass_quad_codes WHERE source = 'pass' AND retired_at IS NULL AND pass_id IN (?, ?)",
    )
      .bind(guest.id, rolling.id)
      .all();
    expect(live.results.length).toBe(2);
    const door = await kit.scanner({ templateIds: [tpl], settings: LIST });
    const body = (await rosterOf(door.headers)) as Body;
    const rowOf = async (p: { scanCode?: string | null }) => {
      const h = await hashOf(p.scanCode ?? '');
      return body.entries.find((e) => e.h === h) as Entry;
    };
    for (const p of [guest, rolling]) {
      expect((await rowOf(p))?.q).toBeUndefined();
    }
    const mine = await rowOf(plain);
    expect(mine.q).toMatch(/^[0-9a-f]{6}$/);
  });

  it('keys differ per device', async () => {
    const tpl = await ticketTemplate();
    await kit.scanPass(tpl);
    const a = (await rosterOf(
      (
        await kit.scanner({ templateIds: [tpl], settings: LIST })
      ).headers,
    )) as Body;
    const b = (await rosterOf(
      (
        await kit.scanner({ templateIds: [tpl], settings: LIST })
      ).headers,
    )) as Body;
    expect(a.quadKey).not.toBe(b.quadKey);
  });

  it('gives a kiosk no tag and no key', async () => {
    const tpl = await ticketTemplate();
    await kit.scanPass(tpl);
    const kiosk = await pairKiosk(kit, tpl, { direction: 'in' }, { settings: LIST });
    const res = await kit.get(kiosk.headers, '/kiosk/roster');
    const text = await res.text();
    expect(res.status).toBe(200);
    expect(text).not.toContain('quadKey');
    expect(text).not.toContain('"q"');
  });

  it('derives a different quadKey after a QuadCode reset', async () => {
    const tpl = await ticketTemplate();
    const door = await kit.scanner({ templateIds: [tpl], settings: LIST });
    const before = ((await rosterOf(door.headers)) as Body).quadKey;
    await run(
      kit.env.DB,
      "INSERT INTO quad_resets (id, org_id, mode, started_at, finished_at, total, done, updated_at) VALUES (?, ?, 'live', 1, 2, 0, 0, 2)",
      [`reset-${kit.org.id}`, kit.org.id],
    );
    const after = ((await rosterOf(door.headers)) as Body).quadKey;
    expect(before).toBeTruthy();
    expect(after).toBeTruthy();
    expect(after).not.toBe(before);
  });

  it('sends a pass whose QuadCode changed in a delta, with its new tag', async () => {
    const tpl = await ticketTemplate();
    const pass = await kit.scanPass(tpl);
    const door = await kit.scanner({ templateIds: [tpl], settings: LIST });
    const first = (await rosterOf(door.headers)) as Body;
    const scanHash = await hashOf(pass.scanCode ?? '');
    const oldTag = (first.entries.find((e) => e.h === scanHash) as Entry).q;
    kit.clock.advance(60_000);
    const since = kit.clock.now();
    kit.clock.advance(1000);
    // A reset page bumps the code and leaves the pass row's modified_at alone.
    await run(
      kit.env.DB,
      "UPDATE pass_quad_codes SET retired_at = ? WHERE pass_id = ? AND source = 'pass' AND retired_at IS NULL",
      [kit.clock.now(), pass.id],
    );
    await run(
      kit.env.DB,
      "INSERT INTO pass_quad_codes (id, org_id, mode, source, pass_id, quad_ref, gen, key_version, created_at) VALUES (?, ?, 'live', 'pass', ?, ?, 1, 1, ?)",
      [`next-${pass.id}`, kit.org.id, pass.id, `next-ref-${pass.id}`, kit.clock.now()],
    );
    const delta = (await (await kit.get(door.headers, `/roster?since=${since}`)).json()) as Body;
    const mine = delta.entries.find((e) => e.h === scanHash) as Entry | undefined;
    expect(mine).toBeDefined();
    expect(mine?.q).toMatch(/^[0-9a-f]{6}$/);
    expect(mine?.q).not.toBe(oldTag);
  });
});
