import { beforeAll, describe, expect, it } from 'vitest';
import { jobGrant } from '../../platform/authority.ts';
import { all, first, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { ruleKit } from '../message-rules/test-kit.ts';
import { newPassCode } from '../passes/new-code.ts';
import { scanCodeOf } from '../passes/stored-pass-json.ts';
import { kit as scanKit, setupActionFixture, tpl } from '../scan/act-test-fixtures.ts';
import { clearSettingsCache } from '../settings/service.ts';
import { seedRolling } from '../wallet-providers/rolling-google-test-fixtures.ts';
import { handleQuadBackfill } from './jobs.ts';
import { passQuadText } from './pass-text.ts';
import { swapGuestRow } from './repo-guest.ts';
import {
  planGuestQuad,
  planPassQuad,
  planQuad,
  QuadCodeExhaustedError,
  quadCodeOfPass,
  withQuadRetry,
} from './service.ts';
import { startQuadBackfill } from './start.ts';

const MIGRATION_QUAD = '0592_quad_codes.sql';
const TEXT = /^[2-9CFHJKMPRTVWX]{4} [2-9CFHJKMPRTVWX]{4}$/;
const json = { 'content-type': 'application/json' };

async function setup() {
  const kit = await ruleKit();
  await run(
    kit.env.DB,
    "INSERT OR REPLACE INTO settings (scope, key, value, updated_by, updated_at) VALUES ('platform', 'print.enabled', 'true', 'test', 1)",
  );
  clearSettingsCache(kit.env.DB);
  const api = (method: string, path: string, body?: unknown) =>
    kit.api(path, {
      method,
      headers: { ...kit.auth.admin(), ...json },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const pass = await kit.datedPass({}, 'holder@example.com');
  const rows = (passId: string) =>
    all<{
      source: string;
      gen: number;
      salt: number;
      retired_at: number | null;
      print_id: string | null;
    }>(
      kit.env.DB,
      'SELECT source, gen, salt, retired_at, print_id FROM pass_quad_codes WHERE pass_id = ? ORDER BY created_at, gen',
      [passId],
    );
  return { kit, api, pass, rows };
}

describe(`QuadCode storage (${MIGRATION_QUAD})`, () => {
  it('a new pass gets one live row and reads back as XXXX XXXX', async () => {
    const { kit, api, pass, rows } = await setup();
    expect(await rows(pass.id)).toMatchObject([{ source: 'pass', gen: 0, retired_at: null }]);
    const res = await api('GET', `/passes/${pass.id}`);
    const body = (await res.json()) as { quadCode: string | null };
    expect(body.quadCode).toMatch(TEXT);
    const column = await first<{ scan_code: string }>(
      kit.env.DB,
      'SELECT scan_code FROM passes WHERE id = ?',
      [pass.id],
    );
    const code = await scanCodeOf(jobCtxOf(kit), {
      id: pass.id,
      orgId: pass.orgId,
      scanCodeDigest: column?.scan_code ?? null,
    });
    expect(body.quadCode).not.toContain(code ?? '-');
  });

  it('skips a taken code by salt, and refuses when every salt is taken', async () => {
    const { kit, pass } = await setup();
    const ctx = jobCtxOf(kit);
    const spec = {
      source: 'pass' as const,
      orgId: pass.orgId,
      mode: pass.mode,
      passId: pass.id,
      fullKey: 'collide-key',
      gen: 7,
    };
    const first0 = await planQuad(ctx, spec);
    expect(first0.salt).toBe(0);
    const insert = (p: typeof first0) =>
      run(
        kit.env.DB,
        `INSERT INTO pass_quad_codes (id, org_id, mode, source, pass_id, print_id, quad_ref, gen, salt, key_version, expires_at, created_at, retired_at)
         VALUES (?, ?, ?, 'pass', ?, NULL, ?, ?, ?, ?, NULL, 1, 1)`,
        [ctx.ids.id(), p.orgId, p.mode, p.passId, p.ref, 100 + p.salt, p.salt, p.keyVersion],
      );
    await insert(first0);
    expect((await planQuad(ctx, spec)).salt).toBe(1);
    for (let i = 1; i < 8; i += 1) await insert(await planQuad(ctx, spec));
    await expect(planQuad(ctx, spec)).rejects.toBeInstanceOf(QuadCodeExhaustedError);
  });

  it('a print gets its own row and a replace retires the old one', async () => {
    const { api, pass, rows } = await setup();
    expect(
      (await api('PUT', `/passes/${pass.id}/channels`, { channels: { paper: 'on' } })).status,
    ).toBe(200);
    const minted = (await (await api('POST', `/passes/${pass.id}/prints`)).json()) as {
      id: string;
      quadCode: string | null;
    };
    expect(minted.quadCode).toMatch(TEXT);
    expect(
      (await rows(pass.id)).filter((r) => r.source === 'print' && r.retired_at === null),
    ).toHaveLength(1);
    const again = (await (
      await api('POST', `/passes/${pass.id}/prints`, { replace: true })
    ).json()) as { id: string; quadCode: string | null };
    expect(again.id).not.toBe(minted.id);
    const prints = (await rows(pass.id)).filter((r) => r.source === 'print');
    expect(prints.filter((r) => r.retired_at === null)).toHaveLength(1);
    expect(prints.length).toBe(2);
  });

  it('the backfill gives a pass with no row its code, the one the pass would have shown', async () => {
    const { kit, api, pass, rows } = await setup();
    const before = ((await (await api('GET', `/passes/${pass.id}`)).json()) as { quadCode: string })
      .quadCode;
    await run(kit.env.DB, 'DELETE FROM pass_quad_codes WHERE pass_id = ?', [pass.id]);
    const ctx = jobCtxOf(kit);
    await handleQuadBackfill({ kind: 'quad.backfill', orgId: pass.orgId, after: '' }, ctx);
    expect(await rows(pass.id)).toHaveLength(1);
    const stored = await first<{ scan_code: string }>(
      kit.env.DB,
      'SELECT scan_code FROM passes WHERE id = ?',
      [pass.id],
    );
    const after = await quadCodeOfPass(ctx, {
      id: pass.id,
      orgId: pass.orgId,
      mode: pass.mode,
      scanCodeDigest: stored?.scan_code ?? null,
    });
    expect(after).toBe(before);
    expect(before).toMatch(TEXT);
  });

  it('a guest pass has no static code and the backfill skips it', async () => {
    const { kit, pass, rows } = await setup();
    await run(kit.env.DB, 'DELETE FROM pass_quad_codes WHERE pass_id = ?', [pass.id]);
    const ctx = jobCtxOf(kit);
    const g = jobGrant(ctx, {
      purpose: 'org_mode.job.kiosk.guest_mint',
      job: 'kiosk.guest_mint',
      orgId: pass.orgId,
      mode: pass.mode,
      tables: ['pass_quad_codes'],
    });
    swapGuestRow(g, null, await planGuestQuad(ctx, pass, 9999999999999), kit.clock.now());
    await g.commit();
    await handleQuadBackfill({ kind: 'quad.backfill', orgId: pass.orgId, after: '' }, ctx);
    expect((await rows(pass.id)).map((r) => r.source)).toEqual(['guest']);
    expect(
      await quadCodeOfPass(ctx, {
        id: pass.id,
        orgId: pass.orgId,
        mode: pass.mode,
        scanCodeDigest: null,
      }),
    ).toBeNull();
  });

  it('the backfill mints no static row for a rolling pass', async () => {
    const { kit, pass, rows } = await setup();
    await seedRolling(kit, pass.id);
    await run(kit.env.DB, 'DELETE FROM pass_quad_codes WHERE pass_id = ?', [pass.id]);
    await handleQuadBackfill(
      { kind: 'quad.backfill', orgId: pass.orgId, after: '' },
      jobCtxOf(kit),
    );
    expect(await rows(pass.id)).toEqual([]);
  });

  it('plans one generation above the pass', async () => {
    const { kit, pass } = await setup();
    const plan = await planPassQuad(jobCtxOf(kit), pass, 'another-key');
    expect(plan.gen).toBe(1);
  });

  it('a lost race on the unique index plans again and commits once more', async () => {
    const { kit, pass } = await setup();
    const ctx = jobCtxOf(kit);
    const spec = {
      source: 'pass' as const,
      orgId: pass.orgId,
      mode: pass.mode,
      passId: pass.id,
      fullKey: 'race-key',
      gen: 9,
    };
    const taken = await planQuad(ctx, spec);
    let plans = 0;
    const salts: number[] = [];
    await withQuadRetry(
      async () => {
        plans += 1;
        return plans === 1 ? taken : planQuad(ctx, spec);
      },
      async (plan) => {
        salts.push(plan.salt);
        // The racing mint lands the first plan's code just before this batch.
        if (salts.length === 1)
          await run(
            kit.env.DB,
            `INSERT INTO pass_quad_codes (id, org_id, mode, source, pass_id, print_id, quad_ref, gen, salt, key_version, expires_at, created_at, retired_at)
             VALUES (?, ?, ?, 'pass', ?, NULL, ?, 50, ?, ?, NULL, 1, 1)`,
            [
              ctx.ids.id(),
              plan.orgId,
              plan.mode,
              plan.passId,
              plan.ref,
              plan.salt,
              plan.keyVersion,
            ],
          );
        await run(
          kit.env.DB,
          `INSERT INTO pass_quad_codes (id, org_id, mode, source, pass_id, print_id, quad_ref, gen, salt, key_version, expires_at, created_at, retired_at)
           VALUES (?, ?, ?, 'pass', ?, NULL, ?, ?, ?, ?, NULL, 1, 1)`,
          [
            ctx.ids.id(),
            plan.orgId,
            plan.mode,
            plan.passId,
            plan.ref,
            plan.gen,
            plan.salt,
            plan.keyVersion,
          ],
        );
      },
    );
    expect(plans).toBe(2);
    expect(salts).toEqual([0, 1]);
  });

  it('a failure that is not a lost race is not retried', async () => {
    let commits = 0;
    await expect(
      withQuadRetry(
        async () => ({}) as never,
        async () => {
          commits += 1;
          throw new Error('boom');
        },
      ),
    ).rejects.toThrow('boom');
    expect(commits).toBe(1);
  });

  it('the start hook queues every org once, and prints get rows from the job', async () => {
    const { kit, api, pass, rows } = await setup();
    const ctx = jobCtxOf(kit);
    const sent: unknown[] = [];
    const jobs = { send: async (m: unknown) => void sent.push(m) };
    const hookCtx = { ...ctx, env: { ...ctx.env, JOBS: jobs } } as unknown as typeof ctx;
    await startQuadBackfill(hookCtx);
    await startQuadBackfill(hookCtx);
    expect(sent.length).toBeGreaterThan(0);
    expect(sent).toContainEqual({ kind: 'quad.backfill', orgId: pass.orgId, after: '' });
    const once = sent.length;
    await startQuadBackfill(hookCtx);
    expect(sent.length).toBe(once);
    await api('PUT', `/passes/${pass.id}/channels`, { channels: { paper: 'on' } });
    await api('POST', `/passes/${pass.id}/prints`);
    await run(kit.env.DB, 'DELETE FROM pass_quad_codes WHERE pass_id = ?', [pass.id]);
    await handleQuadBackfill({ kind: 'quad.backfill', orgId: pass.orgId, after: '' }, ctx);
    const made = await rows(pass.id);
    expect(made.map((r) => r.source).sort()).toEqual(['pass', 'print']);
  });
});

describe('QuadCode rotation', () => {
  beforeAll(setupActionFixture);

  it('a new scan code retires the old row and adds the next generation', async () => {
    const pass = await scanKit.scanPass(tpl, {}, { holderEmail: 'holder@example.com' });
    const rows = () =>
      all<{ gen: number; retired_at: number | null }>(
        scanKit.env.DB,
        'SELECT gen, retired_at FROM pass_quad_codes WHERE pass_id = ? ORDER BY gen',
        [pass.id],
      );
    expect(await rows()).toHaveLength(1);
    await newPassCode(jobCtxOf({ ctx: scanKit.ctx }), { type: 'system', id: null }, pass.id, null);
    const after = await rows();
    expect(after).toHaveLength(2);
    expect(after.filter((r) => r.retired_at === null)).toMatchObject([{ gen: 1 }]);
  });

  it('the top-level code equals the field code across a rotation window', async () => {
    const pass = await scanKit.scanPass(tpl, {}, { holderEmail: 'holder@example.com' });
    const ctx = jobCtxOf({ ctx: scanKit.ctx });
    const ref = { id: pass.id, orgId: pass.orgId, mode: 'live' as const };
    const oldKey = await scanKit.codeOf(pass.id);
    const digestOf = async () =>
      (
        await first<{ scan_code: string }>(
          scanKit.env.DB,
          'SELECT scan_code FROM passes WHERE id = ?',
          [pass.id],
        )
      )?.scan_code ?? null;
    const before = await passQuadText(ctx, ref, oldKey);
    await newPassCode(ctx, { type: 'system', id: null }, pass.id, null);
    const fullKey = await scanKit.codeOf(pass.id);
    const top = { ...ref, scanCodeDigest: await digestOf() };
    const field = await passQuadText(ctx, ref, fullKey);
    expect(field).toMatch(TEXT);
    expect(await quadCodeOfPass(ctx, top)).toBe(field);
    expect(field).not.toBe(before);
    // The retired scan code no longer derives the live row's code.
    expect(await passQuadText(ctx, ref, oldKey)).toBeNull();
  });

  const liveStatic = (id: string) =>
    all<{ id: string }>(
      scanKit.env.DB,
      "SELECT id FROM pass_quad_codes WHERE pass_id = ? AND source = 'pass' AND retired_at IS NULL",
      [id],
    );

  it('a new scan code leaves a rolling pass no live static row', async () => {
    const pass = await scanKit.scanPass(tpl, {}, { holderEmail: 'holder@example.com' });
    expect(await liveStatic(pass.id)).toHaveLength(1);
    await seedRolling(scanKit, pass.id);
    await newPassCode(jobCtxOf({ ctx: scanKit.ctx }), { type: 'system', id: null }, pass.id, null);
    expect(await liveStatic(pass.id)).toHaveLength(0);
  });

  it('a new scan code leaves a guest pass no live static row', async () => {
    const pass = await scanKit.scanPass(tpl, {}, { holderEmail: 'holder@example.com' });
    const ctx = jobCtxOf({ ctx: scanKit.ctx });
    const g = jobGrant(ctx, {
      purpose: 'org_mode.job.kiosk.guest_mint',
      job: 'kiosk.guest_mint',
      orgId: pass.orgId,
      mode: pass.mode,
      tables: ['pass_quad_codes'],
    });
    swapGuestRow(g, null, await planGuestQuad(ctx, pass, 9999999999999), scanKit.clock.now());
    await g.commit();
    await newPassCode(ctx, { type: 'system', id: null }, pass.id, null);
    expect(await liveStatic(pass.id)).toHaveLength(0);
  });
});
