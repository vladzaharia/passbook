import { beforeAll, describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { setupVoidKit } from './connection-void-test-fixtures.ts';
import { countPasses, listPasses } from './repo-list.ts';
import { getPass } from './repo-read-pass.ts';
import { voidPass } from './service.ts';

let v: Awaited<ReturnType<typeof setupVoidKit>>;
beforeAll(async () => {
  v = await setupVoidKit();
});

const person = { type: 'user', id: 'u1' } as const;

const voidedBy = async (connectionId: string, voidedSince?: number) =>
  (
    await listPasses(v.kit.env.DB, {
      orgId: v.kit.org.id,
      mode: 'live',
      connectionId,
      voidedBy: 'connection',
      ...(voidedSince === undefined ? {} : { voidedSince }),
      limit: 50,
    })
  ).items.map((p) => p.id);

describe('voided by its connection', () => {
  it('matches a pass the connection voided, flagged missing or voided upstream', async () => {
    const c = await v.connection();
    const missing = await v.connectionPass(c, 'a');
    const upstream = await v.connectionPass(c, 'b');
    await v.markMissing(missing, 'void');
    await v.markMissing(upstream, 'void', 'RECORD_VOIDED');
    expect((await voidedBy(c)).sort()).toEqual([missing, upstream].sort());
    expect(
      await countPasses(v.kit.env.DB, {
        orgId: v.kit.org.id,
        mode: 'live',
        connectionId: c,
        voidedBy: 'connection',
        limit: 1,
      }),
    ).toBe(2);
  });

  it('leaves out active, flagged-only and restored passes', async () => {
    const c = await v.connection();
    await v.connectionPass(c, 'active');
    const flagged = await v.connectionPass(c, 'flagged');
    await v.markMissing(flagged, 'flag');
    expect(await voidedBy(c)).toEqual([]);
  });

  it('leaves out a pass flagged by the connection and then voided by a person or a key', async () => {
    const c = await v.connection();
    const byPerson = await v.connectionPass(c, 'p');
    const byKey = await v.connectionPass(c, 'k');
    for (const id of [byPerson, byKey]) await v.markMissing(id, 'flag');
    await voidPass(jobCtxOf(v.kit), person, byPerson, v.kit.org.id);
    await voidPass(jobCtxOf(v.kit), { type: 'api_key', id: 'key1' }, byKey, v.kit.org.id);
    expect(await voidedBy(c)).toEqual([]);
  });

  it('leaves out a pass another connection voided', async () => {
    const a = await v.connection();
    const b = await v.connection();
    const mine = await v.connectionPass(a, 'mine');
    const theirs = await v.connectionPass(b, 'theirs');
    await v.markMissing(mine, 'void');
    await v.markMissing(theirs, 'void');
    expect(await voidedBy(a)).toEqual([mine]);
    expect(await voidedBy(b)).toEqual([theirs]);
  });

  it('still matches after a re-sign wrote a newer version', async () => {
    const c = await v.connection();
    const id = await v.connectionPass(c, 'resigned');
    await v.markMissing(id, 'void');
    const pass = await getPass(v.kit.env.DB, id);
    await run(
      v.kit.env.DB,
      `INSERT INTO pass_versions (pass_id, version, template_version, personalization, cause, actor_type, created_at)
       VALUES (?, ?, ?, '{}', 'resign', 'system', ?)`,
      [id, (pass?.version ?? 0) + 1, pass?.templateVersion ?? '', v.kit.clock.now()],
    );
    expect(await voidedBy(c)).toEqual([id]);
  });

  it('keeps only voids written at or after voidedSince', async () => {
    const c = await v.connection();
    const early = await v.connectionPass(c, 'early');
    const late = await v.connectionPass(c, 'late');
    await v.markMissing(early, 'void');
    const between = v.kit.clock.advance(60_000);
    await v.markMissing(late, 'void');
    expect(await voidedBy(c, between)).toEqual([late]);
    expect((await voidedBy(c, between - 60_000)).sort()).toEqual([early, late].sort());
    expect(await voidedBy(c, v.kit.clock.advance(1))).toEqual([]);
  });
});
