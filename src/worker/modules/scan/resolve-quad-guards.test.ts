import { beforeAll, describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { scanCodeDigest } from '../passes/scan-code-at-rest.ts';
import { QUAD_ORG_MISSES_PER_HOUR } from '../quad-codes/caps.ts';
import { quadCodeOfPass } from '../quad-codes/service.ts';
import { seedRolling } from '../wallet-providers/rolling-google-test-fixtures.ts';
import { body, door, kit, resolve, setupResolveFixture, tpl } from './resolve-test-fixtures.ts';

beforeAll(setupResolveFixture);

const HOUR = 3_600_000;

async function quadOf(passId: string) {
  const row = await first<{ org_id: string; mode: 'live' | 'test' }>(
    kit.env.DB,
    'SELECT org_id, mode FROM passes WHERE id = ?',
    [passId],
  );
  if (!row) throw new Error('no pass');
  const text = await quadCodeOfPass(kit.ctx, {
    id: passId,
    orgId: row.org_id,
    mode: row.mode,
    scanCodeDigest: await scanCodeDigest(await kit.codeOf(passId)),
  });
  if (!text) throw new Error('no quad code');
  return { text, orgId: row.org_id };
}

const orgMisses = async (orgId: string) => {
  const at = kit.clock.now() - (kit.clock.now() % HOUR);
  return (
    (
      await first<{ count: number }>(
        kit.env.DB,
        'SELECT count FROM counters WHERE key = ? AND window_start = ?',
        [`quad:miss:h:${orgId}:live`, at],
      )
    )?.count ?? 0
  );
};

describe('typed QuadCode guards', () => {
  it('a missed quad in act counts on the org cap', async () => {
    const s = await door();
    const pass = await kit.scanPass(tpl);
    const { text, orgId } = await quadOf(pass.id);
    const gone = `${text.slice(0, -1)}${text.endsWith('2') ? '3' : '2'}`;
    const before = await orgMisses(orgId);
    const res = await kit.post(s.headers, '/actions', {
      ...body({ code: gone, method: 'manual' }),
      actionId: 'check_in',
    });
    const j = await res.json();
    expect((j as { reason?: string }).reason).toBe('not_found');
    expect(await orgMisses(orgId)).toBe(before + 1);
  });

  it('a member number still resolves while the quad cap is full', async () => {
    const s = await door();
    const pass = await kit.scanPass(tpl);
    const { orgId } = await quadOf(pass.id);
    const at = kit.clock.now() - (kit.clock.now() % HOUR);
    await run(
      kit.env.DB,
      'INSERT OR REPLACE INTO counters (key, window_start, count) VALUES (?, ?, ?)',
      [`quad:miss:h:${orgId}:live`, at, QUAD_ORG_MISSES_PER_HOUR],
    );
    const serial = await first<{ s: string }>(
      kit.env.DB,
      'SELECT serial AS s FROM passes WHERE id = ?',
      [pass.id],
    );
    expect(serial?.s).toBeTruthy();
    const found = await resolve(s.headers, { code: serial?.s, method: 'manual' });
    expect(found.out.card?.passId).toBe(pass.id);
    const nothing = await resolve(s.headers, { code: '2345 6789', method: 'manual' });
    expect(nothing.status).toBe(429);
    await run(kit.env.DB, 'DELETE FROM counters WHERE key = ?', [`quad:miss:h:${orgId}:live`]);
  });

  it('an expired quad row is a miss', async () => {
    const s = await door();
    const pass = await kit.scanPass(tpl);
    const { text } = await quadOf(pass.id);
    await run(kit.env.DB, 'UPDATE pass_quad_codes SET expires_at = ? WHERE pass_id = ?', [
      kit.clock.now() - 1,
      pass.id,
    ]);
    const { out } = await resolve(s.headers, { code: text, method: 'manual' });
    expect(out.reason).toBe('not_found');
  });

  it('an expired quad code is a counted not_found', async () => {
    const s = await door();
    const pass = await kit.scanPass(tpl);
    const { text, orgId } = await quadOf(pass.id);
    await run(kit.env.DB, 'UPDATE pass_quad_codes SET expires_at = ? WHERE pass_id = ?', [
      kit.clock.now() - 1,
      pass.id,
    ]);
    const before = await orgMisses(orgId);
    const res = await kit.post(s.headers, '/resolve', body({ code: text, method: 'manual' }));
    expect(((await res.json()) as { reason?: string }).reason).toBe('not_found');
    expect(await orgMisses(orgId)).toBe(before + 1);
  });

  it('a replaced quad code in act counts on the org cap', async () => {
    const s = await door();
    const pass = await kit.scanPass(tpl);
    const { text, orgId } = await quadOf(pass.id);
    await run(kit.env.DB, 'UPDATE pass_quad_codes SET retired_at = ? WHERE pass_id = ?', [
      kit.clock.now(),
      pass.id,
    ]);
    const before = await orgMisses(orgId);
    const res = await kit.post(s.headers, '/actions', {
      ...body({ code: text, method: 'manual' }),
      actionId: 'check_in',
    });
    expect(((await res.json()) as { reason?: string }).reason).toBe('code_replaced');
    expect(await orgMisses(orgId)).toBe(before + 1);
  });

  it('a typed static code of a rolling pass is a miss', async () => {
    const s = await door();
    const pass = await kit.scanPass(tpl);
    const { text, orgId } = await quadOf(pass.id);
    await seedRolling(kit, pass.id);
    const before = await orgMisses(orgId);
    const { out } = await resolve(s.headers, { code: text, method: 'manual' });
    expect(out.reason).toBe('not_found');
    expect(await orgMisses(orgId)).toBe(before + 1);
  });
});
