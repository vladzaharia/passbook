import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { setAtRest } from '../../../../test/helpers/at-rest.ts';
import { quadText } from '../../../shared/quad-code.ts';
import { first, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { scanCodeOf } from '../passes/stored-pass-json.ts';
import { kit, setupActionFixture } from '../scan/act-test-fixtures.ts';
import { rosterOf } from '../scan/offline-test-fixtures.ts';
import { key } from '../scan/test-kit.ts';
import { quadOf } from './derive.ts';
import { handleQuadBackfill } from './jobs.ts';
import { liveQuadRow } from './repo.ts';
import { quadCodeOfPass } from './service.ts';

let tpl: string;
beforeAll(async () => {
  await setupActionFixture();
  tpl = await kit.scanTemplate('Ticket', {
    actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in' }],
  });
});
afterEach(() => setAtRest());

const TEXT = /^[2-9CFHJKMPRTVWX]{4} [2-9CFHJKMPRTVWX]{4}$/;

async function made() {
  setAtRest({ redact: true });
  const pass = await kit.scanPass(tpl);
  const column = await first<{ scan_code: string }>(
    kit.env.DB,
    'SELECT scan_code FROM passes WHERE id = ?',
    [pass.id],
  );
  const ref = { id: pass.id, orgId: kit.org.id, mode: 'live' as const };
  const code = await kit.codeOf(pass.id);
  return { pass, ref, code, column: column?.scan_code ?? null };
}

/** The code derived from the real scan code and the live row: what the switches-off build shows. */
async function derivedText(ref: { id: string; orgId: string }, code: string) {
  const row = await liveQuadRow(kit.env.DB, ref.orgId, ref.id, 'pass');
  if (!row) throw new Error('no row');
  return quadText(
    await quadOf(kit.env, {
      source: 'pass',
      orgId: ref.orgId,
      mode: 'live',
      fullKey: code,
      gen: row.gen,
      salt: row.salt,
      keyVersion: row.keyVersion,
    }),
  );
}

describe('QuadCode with the scan-code switches on', () => {
  it('holds a digest in the column and shows the code of the real scan code', async () => {
    const { ref, code, column } = await made();
    expect(column).toMatch(/^[0-9a-f]{64}$/);
    expect(column).not.toBe(code);
    const text = await quadCodeOfPass(jobCtxOf(kit), { ...ref, scanCodeDigest: column });
    expect(text).toMatch(TEXT);
    expect(text).toBe(await derivedText(ref, code));
  });

  it('the backfill mints the same code for a pass whose column holds the digest', async () => {
    const { ref, code, column } = await made();
    const ctx = jobCtxOf(kit);
    const before = await quadCodeOfPass(ctx, { ...ref, scanCodeDigest: column });
    await run(kit.env.DB, 'DELETE FROM pass_quad_codes WHERE pass_id = ?', [ref.id]);
    expect(await quadCodeOfPass(ctx, { ...ref, scanCodeDigest: column })).toBeNull();
    await handleQuadBackfill({ kind: 'quad.backfill', orgId: ref.orgId, after: '' }, ctx);
    const after = await quadCodeOfPass(ctx, { ...ref, scanCodeDigest: column });
    expect(after).toBe(before);
    expect(after).toBe(await derivedText(ref, code));
  });

  it('a typed QuadCode resolves at the door', async () => {
    const { pass, ref, column } = await made();
    const text = await quadCodeOfPass(jobCtxOf(kit), { ...ref, scanCodeDigest: column });
    const door = await kit.scanner({ templateIds: [tpl] });
    for (const typed of [text ?? '', (text ?? '').replace(' ', '').toLowerCase()]) {
      const res = await kit.post(door.headers, '/resolve', {
        idempotencyKey: key(),
        input: { code: typed, method: 'manual' },
        clientTs: kit.clock.now(),
      });
      const out = (await res.json()) as { card?: { passId: string } };
      expect(out.card?.passId).toBe(pass.id);
    }
  });

  it('the offline roster tags the pass with HMAC(quadKey, Q)', async () => {
    const { ref, column } = await made();
    const text = await quadCodeOfPass(jobCtxOf(kit), { ...ref, scanCodeDigest: column });
    const door = await kit.scanner({
      templateIds: [tpl],
      settings: { offline: true, whenOffline: 'list' },
    });
    const body = (await rosterOf(door.headers)) as Awaited<ReturnType<typeof rosterOf>> & {
      quadKey?: string;
      entries: { q?: string }[];
    };
    expect(body.quadKey).toBeTruthy();
    const raw = Uint8Array.from(
      atob((body.quadKey ?? '').replace(/-/g, '+').replace(/_/g, '/')),
      (c) => c.charCodeAt(0),
    );
    const hmac = await crypto.subtle.importKey(
      'raw',
      raw,
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    const mac = new Uint8Array(
      await crypto.subtle.sign(
        'HMAC',
        hmac,
        new TextEncoder().encode((text ?? '').replace(/\s/g, '')),
      ),
    );
    const tag = [...mac]
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
      .slice(0, 6);
    expect(body.entries.some((e) => (e as { q?: string }).q === tag)).toBe(true);
  });

  it('answers null, not an error, when the seal is gone', async () => {
    const { ref, column } = await made();
    await run(kit.env.DB, 'DELETE FROM pass_scan_code_seals WHERE pass_id = ?', [ref.id]);
    await expect(
      scanCodeOf(jobCtxOf(kit), { ...ref, scanCodeDigest: column }),
    ).rejects.toMatchObject({
      code: 'SCAN_CODE_SEAL_MISSING',
    });
    expect(await quadCodeOfPass(jobCtxOf(kit), { ...ref, scanCodeDigest: column })).toBeNull();
  });
});
