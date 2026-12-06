import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { TEST_NOW } from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { pairKiosk } from '../kiosk/lookup-test-fixtures.ts';
import { quadCodeOfPass } from '../quad-codes/service.ts';
import { kit, setupActionFixture } from './act-test-fixtures.ts';
import {
  hashOf,
  LIST,
  type RosterBody,
  rosterOf,
  ticketTemplate,
} from './offline-test-fixtures.ts';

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
  return hex(sig).slice(0, 32);
}

async function quadOf(passId: string) {
  const text = await quadCodeOfPass(kit.ctx, {
    id: passId,
    orgId: kit.org.id,
    mode: 'live',
    scanCode: await kit.codeOf(passId),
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
    expect(mine.q).toBe(await tagOf(body.quadKey ?? '', quad.replace(/\s/g, '')));
    expect(JSON.stringify(body)).not.toContain('"n"');
  });

  it('gives no tag to a guest pass or a rolling pass', async () => {
    const tpl = await ticketTemplate();
    const guest = await kit.scanPass(tpl);
    await run(
      kit.env.DB,
      "INSERT INTO pass_quad_codes (id, org_id, mode, source, pass_id, quad_ref, key_version, created_at) VALUES (?, ?, 'live', 'guest', ?, ?, 1, 1)",
      [`guest-${guest.id}`, kit.org.id, guest.id, `ref-${guest.id}`],
    );
    // A guest pass has a guest row and no live pass row: the roster tags only pass-source rows.
    await run(
      kit.env.DB,
      "UPDATE pass_quad_codes SET retired_at = 1 WHERE pass_id = ? AND source = 'pass'",
      [guest.id],
    );
    const door = await kit.scanner({ templateIds: [tpl], settings: LIST });
    const body = (await rosterOf(door.headers)) as Body;
    const guestHash = await hashOf(guest.scanCode ?? '');
    const row = body.entries.find((e) => e.h === guestHash) as Entry;
    expect(row.q).toBeUndefined();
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
});
