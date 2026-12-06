import { beforeEach, describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import { countLinkedSeen, listLinkedRefsAfter, listUnseenRefsAfter } from './repo-linked.ts';
import { createDemo, type Kit, linkedPass, makeKit } from './test-kit.ts';

const SINCE = 1_000;
let kit: Kit;
let connectionId: string;
beforeEach(async () => {
  kit = await makeKit();
  connectionId = (await createDemo(kit)).id;
});

async function pass(
  ref: string,
  synced: number | null,
  error: string | null = null,
  conn = connectionId,
) {
  const p = await linkedPass(kit, conn, ref);
  await run(kit.env.DB, 'UPDATE passes SET last_synced_at = ?, sync_error_code = ? WHERE id = ?', [
    synced,
    error,
    p.id,
  ]);
  await run(kit.env.DB, 'UPDATE connection_links SET updated_at = 0 WHERE local_id = ?', [p.id]);
  return p;
}

const unseen = (after = '', limit = 50, flagged = false, org = kit.org.id, conn = connectionId) =>
  listUnseenRefsAfter(kit.env.DB, org, conn, after, limit, SINCE, flagged);
const counts = (flagged = false, org = kit.org.id) =>
  countLinkedSeen(kit.env.DB, org, connectionId, SINCE, undefined, flagged);

describe('listUnseenRefsAfter', () => {
  it('lists passes not stamped since, with the boundary at exactly since', async () => {
    await pass('a', SINCE - 1);
    await pass('b', SINCE);
    await pass('c', null);
    await pass('d', SINCE + 1);
    expect(await unseen()).toEqual(['a', 'c']);
  });

  it('leaves out passes with a sync error code', async () => {
    await pass('a', SINCE - 1, 'RECORD_INVALID');
    await pass('b', SINCE - 1);
    expect(await unseen()).toEqual(['b']);
  });

  it('keeps a missing-flagged pass only when the policy voids', async () => {
    await pass('a', SINCE - 1, 'RECORD_MISSING');
    expect(await unseen()).toEqual([]);
    expect(await unseen('', 50, true)).toEqual(['a']);
  });

  it('leaves out a ref bound at or after since', async () => {
    const fresh = await pass('a', SINCE - 1);
    const edge = await pass('b', SINCE - 1);
    const old = await pass('c', SINCE - 1);
    await run(kit.env.DB, 'UPDATE connection_links SET updated_at = ? WHERE local_id = ?', [
      SINCE,
      edge.id,
    ]);
    await run(kit.env.DB, 'UPDATE connection_links SET updated_at = ? WHERE local_id = ?', [
      SINCE + 5,
      fresh.id,
    ]);
    await run(kit.env.DB, 'UPDATE connection_links SET updated_at = ? WHERE local_id = ?', [
      SINCE - 1,
      old.id,
    ]);
    expect(await unseen()).toEqual(['c']);
  });

  it('pages with after and limit', async () => {
    for (const ref of ['a', 'b', 'c', 'd']) await pass(ref, 0);
    expect(await unseen('', 2)).toEqual(['a', 'b']);
    expect(await unseen('b', 2)).toEqual(['c', 'd']);
    expect(await unseen('d', 2)).toEqual([]);
  });

  it('is scoped to the org and the connection', async () => {
    const other = (await createDemo(kit)).id;
    await pass('a', 0);
    await pass('z', 0, null, other);
    expect(await unseen()).toEqual(['a']);
    expect(await unseen('', 50, false, 'other-org')).toEqual([]);
    expect(await unseen('', 50, false, kit.org.id, other)).toEqual(['z']);
  });
});

describe('countLinkedSeen', () => {
  it('counts nothing while the credential keyset commitment is malformed, as listPassesByRefs lists nothing', async () => {
    await pass('a', null);
    expect(await counts()).toEqual({ linked: 1, seen: 0, unseen: 1 });
    await run(kit.env.DB, 'DROP TRIGGER credential_ref_keyset_no_update', []);
    for (const bad of ['xyz', 'A'.repeat(64), 'a'.repeat(63)]) {
      await run(kit.env.DB, 'UPDATE credential_ref_keyset SET commitment = ?', [bad]);
      expect(await counts()).toEqual({ linked: 0, seen: 0, unseen: 0 });
      expect(await unseen()).toEqual([]);
    }
  });

  it('counts linked, seen at exactly since, and unseen', async () => {
    await pass('a', SINCE - 1);
    await pass('b', SINCE);
    await pass('c', SINCE + 1);
    await pass('d', null);
    expect(await counts()).toEqual({ linked: 4, seen: 2, unseen: 2 });
  });

  it('counts an errored pass as linked but not unseen, and a fresh bind as not unseen', async () => {
    await pass('a', 0, 'RECORD_INVALID');
    const bound = await pass('b', 0);
    await run(kit.env.DB, 'UPDATE connection_links SET updated_at = ? WHERE local_id = ?', [
      SINCE,
      bound.id,
    ]);
    await pass('c', 0);
    expect(await counts()).toEqual({ linked: 3, seen: 0, unseen: 1 });
  });

  it('with before, counts only passes bound before it', async () => {
    await pass('a', SINCE);
    const late = await pass('b', SINCE);
    await run(kit.env.DB, 'UPDATE connection_links SET updated_at = ? WHERE local_id = ?', [
      SINCE + 10,
      late.id,
    ]);
    expect(await counts()).toEqual({ linked: 2, seen: 2, unseen: 0 });
    expect(
      await countLinkedSeen(kit.env.DB, kit.org.id, connectionId, SINCE, SINCE + 10, false),
    ).toEqual({ linked: 1, seen: 1, unseen: 0 });
  });

  it('follows the flagged policy and is scoped to the org', async () => {
    await pass('a', 0, 'RECORD_MISSING');
    expect(await counts()).toEqual({ linked: 0, seen: 0, unseen: 0 });
    expect(await counts(true)).toEqual({ linked: 1, seen: 0, unseen: 1 });
    expect(await counts(true, 'other-org')).toEqual({ linked: 0, seen: 0, unseen: 0 });
  });
});

describe('listLinkedRefsAfter', () => {
  it('pages linked refs and hides flagged ones unless included', async () => {
    await pass('a', 0);
    await pass('b', 0, 'RECORD_MISSING');
    await pass('c', 0);
    const refs = (after: string, limit: number, flagged: boolean) =>
      listLinkedRefsAfter(kit.env.DB, kit.org.id, connectionId, after, limit, flagged);
    expect(await refs('', 50, false)).toEqual(['a', 'c']);
    expect(await refs('', 2, true)).toEqual(['a', 'b']);
    expect(await refs('b', 50, true)).toEqual(['c']);
  });
});
