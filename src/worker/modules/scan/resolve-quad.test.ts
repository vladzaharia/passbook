import { beforeAll, describe, expect, it } from 'vitest';
import { makeOrg } from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';
import { scanCodeDigest } from '../passes/scan-code-at-rest.ts';
import { QUAD_ORG_MISSES_PER_HOUR } from '../quad-codes/caps.ts';
import { quadCodeOfPass } from '../quad-codes/service.ts';
import { door, kit, resolve, setupResolveFixture, tpl } from './resolve-test-fixtures.ts';

beforeAll(setupResolveFixture);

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
    scanCodeDigest: await scanCodeDigest(await kit.codeOf(passId, row.org_id)),
  });
  if (!text) throw new Error('no quad code');
  return text;
}

async function orgOf(passId: string) {
  return (
    await first<{ org_id: string }>(kit.env.DB, 'SELECT org_id FROM passes WHERE id = ?', [passId])
  )?.org_id;
}

describe('resolve: typed QuadCode', () => {
  it('a typed quad finds the pass, with or without the space', async () => {
    const s = await door();
    const pass = await kit.scanPass(tpl);
    const text = await quadOf(pass.id);
    for (const code of [text, text.replace(' ', '').toLowerCase()]) {
      const { out } = await resolve(s.headers, { code, method: 'manual' });
      expect(out.card?.passId).toBe(pass.id);
    }
  });

  it('an aliased character reads as its canonical one', async () => {
    const s = await door();
    const pass = await kit.scanPass(tpl);
    const text = await quadOf(pass.id);
    const aliased = text.replace(/5/g, 'S');
    const { out } = await resolve(s.headers, { code: aliased, method: 'manual' });
    expect(out.card?.passId).toBe(pass.id);
  });

  it('a camera read of a quad does not resolve', async () => {
    const s = await door();
    const pass = await kit.scanPass(tpl);
    const text = await quadOf(pass.id);
    expect((await resolve(s.headers, { code: text, method: 'camera' })).out.reason).toBe(
      'not_found',
    );
  });

  it('a retired row says replaced and shows no pass', async () => {
    const s = await door();
    const pass = await kit.scanPass(tpl);
    const text = await quadOf(pass.id);
    await run(kit.env.DB, 'UPDATE pass_quad_codes SET retired_at = ? WHERE pass_id = ?', [
      kit.clock.now(),
      pass.id,
    ]);
    const { out } = await resolve(s.headers, { code: text, method: 'manual' });
    expect(out.reason).toBe('code_replaced');
    expect(out.card ?? null).toBeNull();
  });

  it('a voided pass is refused though its row is live', async () => {
    const s = await door();
    const pass = await kit.scanPass(tpl);
    const text = await quadOf(pass.id);
    await run(
      kit.env.DB,
      "UPDATE passes SET status='voided', lifecycle_generation=lifecycle_generation+1 WHERE id = ?",
      [pass.id],
    );
    const { out } = await resolve(s.headers, { code: text, method: 'manual' });
    expect(out.reason).toBe('voided');
  });

  it('a quad of another mode misses', async () => {
    const s = await door();
    const pass = await kit.scanPass(tpl, {}, { mode: 'test' });
    const text = await quadOf(pass.id);
    expect((await resolve(s.headers, { code: text, method: 'manual' })).out.reason).toBe(
      'not_found',
    );
  });

  it('a quad of another org misses', async () => {
    const s = await door();
    const other = await makeOrg(kit.fx);
    const foreign = await kit.scanTemplate(
      'Foreign',
      { actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in' }] },
      { orgId: other.id },
    );
    const pass = await kit.scanPass(foreign, {}, { orgId: other.id });
    const text = await quadOf(pass.id);
    expect((await resolve(s.headers, { code: text, method: 'manual' })).out.reason).toBe(
      'not_found',
    );
  });

  it('past the org cap typed quads return 429 while a scan code still resolves', async () => {
    const s = await door();
    const pass = await kit.scanPass(tpl);
    const text = await quadOf(pass.id);
    const now = kit.clock.now();
    const at = now - (now % 3_600_000);
    await run(
      kit.env.DB,
      'INSERT OR REPLACE INTO counters (key, window_start, count) VALUES (?, ?, ?)',
      [`quad:miss:h:${await orgOf(pass.id)}:live`, at, QUAD_ORG_MISSES_PER_HOUR],
    );
    expect((await resolve(s.headers, { code: text, method: 'manual' })).status).toBe(429);
    const scan = await resolve(s.headers, { code: await kit.codeOf(pass.id), method: 'camera' });
    expect(scan.out.card?.passId).toBe(pass.id);
  });
});
