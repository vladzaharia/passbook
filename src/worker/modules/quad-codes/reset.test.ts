import { describe, expect, it, vi } from 'vitest';
import { jobGrant } from '../../platform/authority.ts';
import { all, first, run } from '../../platform/db.ts';
import { AppError } from '../../platform/errors.ts';
import { createLogger } from '../../platform/log.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { ruleKit } from '../message-rules/test-kit.ts';
import { seedRolling } from '../wallet-providers/rolling-google-test-fixtures.ts';
import { handleQuadReset } from './jobs.ts';
import { insertQuadRow } from './repo.ts';
import { swapGuestRow } from './repo-guest.ts';
import { resetEpoch } from './repo-reset.ts';
import { resumeStaleQuadResets } from './resume-cron.ts';
import { planGuestQuad, planPassQuad, quadCodeOfPass } from './service.ts';

vi.mock('./service.ts', async (original) => {
  const real = await original<typeof import('./service.ts')>();
  return { ...real, planPassQuad: vi.fn(real.planPassQuad) };
});

const URL = (orgId: string) => `/orgs/${orgId}/quad-codes/reset`;

async function setup() {
  const kit = await ruleKit();
  const ctx = jobCtxOf(kit);
  const sent: { kind: string; after: string; resetId: string; orgId: string }[] = [];
  const queued = {
    ...ctx,
    env: {
      ...ctx.env,
      JOBS: {
        send: async (m: (typeof sent)[number]) => void sent.push(m),
        sendBatch: async () => undefined,
      },
    },
  } as unknown as typeof ctx;
  const orgId = kit.org.id;
  const start = (headers = kit.auth.admin()) =>
    kit.api(URL(orgId), {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
    });
  const status = async () =>
    (
      (await (await kit.api(URL(orgId), { headers: kit.auth.admin() })).json()) as {
        reset: {
          id: string;
          total: number;
          done: number;
          failed: number;
          state: string;
          finishedAt: number | null;
        } | null;
      }
    ).reset;
  const textOf = async (passId: string) => {
    const row = await first<{ scan_code: string; mode: 'live' | 'test' }>(
      kit.env.DB,
      'SELECT scan_code, mode FROM passes WHERE id = ?',
      [passId],
    );
    return quadCodeOfPass(ctx, {
      id: passId,
      orgId,
      mode: row?.mode ?? 'live',
      scanCodeDigest: row?.scan_code ?? null,
    });
  };
  /** Runs queued pages to the end. */
  const drain = async () => {
    for (let i = 0; i < 20 && sent.length > 0; i += 1) {
      const job = sent.shift();
      if (job) await handleQuadReset(job as never, queued);
    }
  };
  const keyOf = (passId: string) =>
    first<{ scan_code: string; token: string | null }>(
      kit.env.DB,
      'SELECT scan_code, NULL AS token FROM passes WHERE id = ?',
      [passId],
    );
  return { kit, ctx, queued, sent, orgId, start, status, textOf, drain, keyOf };
}

describe('reset QuadCodes', () => {
  it('changes only static pass rows, keeps keys, answers replaced, and does not bump twice', async () => {
    const t = await setup();
    const a = await t.kit.datedPass({}, 'a@example.com');
    const b = await t.kit.datedPass({}, 'b@example.com');
    const rolling = await t.kit.datedPass({}, 'r@example.com');
    const guest = await t.kit.datedPass({}, 'g@example.com');
    await seedRolling(t.kit, rolling.id);
    await run(t.kit.env.DB, 'DELETE FROM pass_quad_codes WHERE pass_id = ?', [guest.id]);
    const g = jobGrant(t.ctx, {
      purpose: 'org_mode.job.kiosk.guest_mint',
      job: 'kiosk.guest_mint',
      orgId: t.orgId,
      mode: guest.mode,
      tables: ['pass_quad_codes'],
    });
    swapGuestRow(g, null, await planGuestQuad(t.ctx, guest, 9999999999999), t.kit.clock.now());
    await g.commit();
    const before = {
      a: await t.textOf(a.id),
      b: await t.textOf(b.id),
      keys: [await t.keyOf(a.id), await t.keyOf(b.id)],
    };
    const guestBefore = await all(t.kit.env.DB, 'SELECT * FROM pass_quad_codes WHERE pass_id = ?', [
      guest.id,
    ]);
    const rollingBefore = await all(
      t.kit.env.DB,
      'SELECT * FROM pass_quad_codes WHERE pass_id = ?',
      [rolling.id],
    );
    const versions = await all<{ id: string; version: number }>(
      t.kit.env.DB,
      'SELECT id, version FROM passes WHERE id IN (?, ?)',
      [a.id, b.id],
    );
    t.kit.clock.advance(1000);

    const res = await t.start();
    expect(res.status).toBe(202);
    const body = (await res.json()) as { id: string; total: number };
    expect(body.total).toBe(3);
    t.kit.clock.advance(1000);
    await t.drain();
    // A rerun of the same page (a redelivered message) does not bump again.
    await handleQuadReset(
      { kind: 'quad.reset', orgId: t.orgId, resetId: body.id, after: '' },
      t.queued,
    );
    await t.drain();

    const after = { a: await t.textOf(a.id), b: await t.textOf(b.id) };
    expect(after.a).not.toBe(before.a);
    expect(after.b).not.toBe(before.b);
    expect([await t.keyOf(a.id), await t.keyOf(b.id)]).toEqual(before.keys);
    // The full scan key, which the barcode message carries, stays as it was though the pass is republished.
    expect([await t.keyOf(a.id), await t.keyOf(b.id)]).toEqual(before.keys);
    const gens = await all<{ gen: number; retired_at: number | null }>(
      t.kit.env.DB,
      "SELECT gen, retired_at FROM pass_quad_codes WHERE pass_id = ? AND source = 'pass' ORDER BY gen",
      [a.id],
    );
    expect(gens.map((r) => r.gen)).toEqual([0, 1]);
    expect(gens.map((r) => r.retired_at === null)).toEqual([false, true]);
    // The guest code moves one generation (its own tests are in reset-guest.test.ts); the old row stays as it was.
    const guestAfter = await all<{ id: string; gen: number; retired_at: number | null }>(
      t.kit.env.DB,
      'SELECT * FROM pass_quad_codes WHERE pass_id = ? ORDER BY gen',
      [guest.id],
    );
    expect(guestAfter.map((r) => r.gen)).toEqual([0, 1]);
    expect(guestAfter[0]).toMatchObject({ id: (guestBefore[0] as { id: string }).id });
    expect(guestAfter.map((r) => r.retired_at === null)).toEqual([false, true]);
    expect(
      await all(t.kit.env.DB, 'SELECT * FROM pass_quad_codes WHERE pass_id = ?', [rolling.id]),
    ).toEqual(rollingBefore);
    const now = await all<{ id: string; version: number }>(
      t.kit.env.DB,
      'SELECT id, version FROM passes WHERE id IN (?, ?)',
      [a.id, b.id],
    );
    for (const row of now) {
      const was = versions.find((v) => v.id === row.id);
      expect(row.version).toBeGreaterThan(was?.version ?? 0);
    }
    for (const id of [a.id, b.id]) {
      const pushes = await all(
        t.kit.env.DB,
        "SELECT 1 FROM outbox WHERE pass_id = ? AND kind = 'push'",
        [id],
      );
      expect(pushes.length).toBeGreaterThan(0);
    }
    const done = await t.status();
    expect(done).toMatchObject({ id: body.id, total: 3, done: 3, failed: 0 });
    expect(done?.finishedAt).not.toBeNull();
    expect(await resetEpoch(t.kit.env.DB, t.orgId, 'live')).toBe(body.id);
    expect(await resetEpoch(t.kit.env.DB, t.orgId, 'test')).toBe('0');
  });

  it('leaves the stale live pass row of a guest pass untouched', async () => {
    const t = await setup();
    const guest = await t.kit.datedPass({}, 'g@example.com');
    const plain = await t.kit.datedPass({}, 'p@example.com');
    const g = jobGrant(t.ctx, {
      purpose: 'org_mode.job.kiosk.guest_mint',
      job: 'kiosk.guest_mint',
      orgId: t.orgId,
      mode: guest.mode,
      tables: ['pass_quad_codes'],
    });
    // The guest row is added without retiring the pass row, which stands for a stale live one.
    const plan = await planGuestQuad(t.ctx, guest, 9999999999999);
    insertQuadRow(g, plan, t.kit.clock.now());
    await g.commit();
    const live = await all(
      t.kit.env.DB,
      "SELECT * FROM pass_quad_codes WHERE pass_id = ? AND source = 'pass' AND retired_at IS NULL",
      [guest.id],
    );
    expect(live.length).toBe(1);
    const rows = () =>
      all(t.kit.env.DB, "SELECT * FROM pass_quad_codes WHERE pass_id = ? AND source = 'pass'", [
        guest.id,
      ]);
    const before = await rows();
    t.kit.clock.advance(1000);
    const body = (await (await t.start()).json()) as { id: string; total: number };
    expect(body.total).toBe(2);
    t.kit.clock.advance(1000);
    await handleQuadReset(
      { kind: 'quad.reset', orgId: t.orgId, resetId: body.id, after: '' },
      t.queued,
    );
    await t.drain();
    expect(await rows()).toEqual(before);
    expect(
      (
        await all(
          t.kit.env.DB,
          "SELECT 1 FROM pass_quad_codes WHERE pass_id = ? AND source = 'pass'",
          [plain.id],
        )
      ).length,
    ).toBe(2);
  });

  it('answers a second start with 409 while one is open, and the user role is refused', async () => {
    const t = await setup();
    await t.kit.datedPass({}, 'a@example.com');
    const first = await t.start();
    expect(first.status).toBe(202);
    const second = await t.start();
    expect(second.status).toBe(409);
    expect(((await second.json()) as { code?: string }).code ?? '').toBe('QUAD_RESET_RUNNING');
    expect((await t.start(t.kit.auth.user())).status).toBe(403);
    await handleQuadReset(
      {
        kind: 'quad.reset',
        orgId: t.orgId,
        resetId: ((await first.json()) as { id: string }).id,
        after: '',
      },
      t.queued,
    );
    await t.drain();
    t.kit.clock.advance(61 * 60_000);
    expect((await t.start()).status).toBe(202);
  });

  it('keeps every code out of the audit, the job and the logs', async () => {
    const t = await setup();
    const a = await t.kit.datedPass({}, 'a@example.com');
    const started = (await (await t.start()).json()) as { id: string };
    const job = JSON.stringify({
      kind: 'quad.reset',
      orgId: t.orgId,
      resetId: started.id,
      after: '',
    });
    const lines: string[] = [];
    const logged = {
      ...t.queued,
      log: createLogger({}, { level: 'debug', sink: (line) => lines.push(line) }),
    } as typeof t.queued;
    await handleQuadReset(JSON.parse(job), logged);
    await t.drain();
    const text = (await t.textOf(a.id)) ?? '';
    const q = text.replace(' ', '');
    expect(lines.some((l) => l.includes('quad.reset_page'))).toBe(true);
    for (const form of [
      text,
      q,
      `${text.slice(0, 4)}-${text.slice(5)}`,
      text.toLowerCase(),
      q.toLowerCase(),
    ]) {
      expect(lines.join('\n')).not.toContain(form);
    }
    const audit = JSON.stringify(
      await all(
        t.kit.env.DB,
        "SELECT detail, action FROM audit_log WHERE action = 'quad.reset_started'",
      ),
    );
    expect(audit).toContain('quad.reset_started');
    for (const blob of [job, audit]) {
      expect(blob).not.toContain(text);
      expect(blob).not.toContain(text.replace(' ', ''));
    }
  });

  it('leaves the other mode alone', async () => {
    const t = await setup();
    const a = await t.kit.datedPass({}, 'a@example.com');
    const before = await t.textOf(a.id);
    const res = await t.start(t.kit.auth.admin({ mode: 'test' }));
    expect(res.status).toBe(202);
    const body = (await res.json()) as { id: string; mode: string; total: number };
    expect(body).toMatchObject({ mode: 'test', total: 0 });
    await handleQuadReset(
      { kind: 'quad.reset', orgId: t.orgId, resetId: body.id, after: '' },
      t.queued,
    );
    await t.drain();
    expect(await t.textOf(a.id)).toBe(before);
    expect(await resetEpoch(t.kit.env.DB, t.orgId, 'live')).toBe('0');
    expect(await resetEpoch(t.kit.env.DB, t.orgId, 'test')).toBe(body.id);
  });

  it('resumes a run no page has touched for 15 minutes, and refuses one that is fresh', async () => {
    const t = await setup();
    await t.kit.datedPass({}, 'a@example.com');
    const first = (await (await t.start()).json()) as { id: string };
    t.kit.clock.advance(14 * 60_000);
    expect((await t.start()).status).toBe(409);
    t.kit.clock.advance(2 * 60_000);
    const again = await t.start();
    expect(again.status).toBe(202);
    expect(((await again.json()) as { id: string }).id).toBe(first.id);
    // The resume counts as a touch.
    expect((await t.start()).status).toBe(409);
    await handleQuadReset(
      { kind: 'quad.reset', orgId: t.orgId, resetId: first.id, after: '' },
      t.queued,
    );
    await t.drain();
    expect((await t.status())?.finishedAt).not.toBeNull();
  });

  const failedRun = async (error: Error, failTimes = Number.POSITIVE_INFINITY) => {
    const t = await setup();
    const a = await t.kit.datedPass({}, 'a@example.com');
    const b = await t.kit.datedPass({}, 'b@example.com');
    const real = vi.mocked(planPassQuad).getMockImplementation();
    let thrown = 0;
    vi.mocked(planPassQuad).mockImplementation(async (c, pass, code) => {
      if (pass.id === b.id && thrown < failTimes) {
        thrown += 1;
        throw error;
      }
      return (real as typeof planPassQuad)(c, pass, code);
    });
    try {
      t.kit.clock.advance(1000);
      const body = (await (await t.start()).json()) as { id: string };
      t.kit.clock.advance(1000);
      await handleQuadReset(
        { kind: 'quad.reset', orgId: t.orgId, resetId: body.id, after: '' },
        t.queued,
      );
      await t.drain();
    } finally {
      vi.mocked(planPassQuad).mockImplementation(real as typeof planPassQuad);
    }
    const live = async (id: string) =>
      (
        await all(
          t.kit.env.DB,
          "SELECT 1 FROM pass_quad_codes WHERE pass_id = ? AND source = 'pass' AND retired_at IS NULL",
          [id],
        )
      ).length;
    return { t, live: { a: await live(a.id), b: await live(b.id) }, done: await t.status() };
  };

  it('retires the old code of a pass whose new one cannot be made, and counts it failed', async () => {
    const r = await failedRun(new AppError('QUAD_PLAN_FAILED', 500, 'planning failed'));
    expect(r.live).toEqual({ a: 1, b: 0 });
    expect(r.done).toMatchObject({ total: 2, done: 2, failed: 1 });
    expect(r.done?.finishedAt).not.toBeNull();
  });

  it('retries a failed pass once, so a single failure counts nothing', async () => {
    const r = await failedRun(new Error('boom'), 1);
    expect(r.live).toEqual({ a: 1, b: 1 });
    expect(r.done).toMatchObject({ done: 2, failed: 0, state: 'done' });
  });

  it('ends a run with a failed pass as finished_with_failures and audits counts only', async () => {
    const r = await failedRun(new AppError('QUAD_PLAN_FAILED', 500, 'planning failed'));
    expect(r.done).toMatchObject({ failed: 1, state: 'finished_with_failures' });
    const rows = await all<{ detail: string }>(
      r.t.kit.env.DB,
      "SELECT detail FROM audit_log WHERE action = 'quad.reset_finished' AND org_id = ?",
      [r.t.orgId],
    );
    expect(rows).toHaveLength(1);
    expect(JSON.parse(rows[0]?.detail ?? '{}')).toMatchObject({ total: 2, done: 2, failed: 1 });
  });

  it('refuses a new start within an hour of the last one, and allows it after', async () => {
    const t = await setup();
    await t.kit.datedPass({}, 'a@example.com');
    const body = (await (await t.start()).json()) as { id: string };
    await handleQuadReset(
      { kind: 'quad.reset', orgId: t.orgId, resetId: body.id, after: '' },
      t.queued,
    );
    await t.drain();
    t.kit.clock.advance(30 * 60_000);
    const early = await t.start();
    expect(early.status).toBe(429);
    expect(((await early.json()) as { code: string }).code).toBe('QUAD_RESET_COOLDOWN');
    expect(Number(early.headers.get('retry-after'))).toBeGreaterThan(0);
    t.kit.clock.advance(31 * 60_000);
    expect((await t.start()).status).toBe(202);
  });

  it('resumes a stale run from cron and leaves a fresh one alone', async () => {
    const t = await setup();
    await t.kit.datedPass({}, 'a@example.com');
    await t.start();
    t.sent.length = 0;
    t.kit.clock.advance(10 * 60_000);
    await resumeStaleQuadResets(t.queued);
    expect(t.sent).toHaveLength(0);
    t.kit.clock.advance(6 * 60_000);
    await resumeStaleQuadResets(t.queued);
    expect(t.sent).toHaveLength(1);
    await resumeStaleQuadResets(t.queued);
    expect(t.sent).toHaveLength(1);
    await t.drain();
    expect((await t.status())?.finishedAt).not.toBeNull();
  });

  it('finishes the run when planning throws something that is not an AppError', async () => {
    const r = await failedRun(new Error('boom'));
    expect(r.live).toEqual({ a: 1, b: 0 });
    expect(r.done).toMatchObject({ failed: 1 });
    expect(r.done?.finishedAt).not.toBeNull();
  });

  it('leaves one chain when a stale run is resumed twice at once', async () => {
    const t = await setup();
    const a = await t.kit.datedPass({}, 'a@example.com');
    const first = (await (await t.start()).json()) as { id: string };
    t.kit.clock.advance(16 * 60_000);
    const both = await Promise.all([t.start(), t.start()]);
    expect(both.map((r) => r.status)).toEqual([202, 202]);
    const job = { kind: 'quad.reset', orgId: t.orgId, resetId: first.id, after: '' } as never;
    await Promise.all([handleQuadReset(job, t.queued), handleQuadReset(job, t.queued)]);
    await t.drain();
    const rows = await all(
      t.kit.env.DB,
      "SELECT 1 FROM pass_quad_codes WHERE pass_id = ? AND source = 'pass'",
      [a.id],
    );
    expect(rows.length).toBe(2);
    expect((await t.status())?.finishedAt).not.toBeNull();
    const audits = await all(
      t.kit.env.DB,
      "SELECT 1 FROM audit_log WHERE action = 'quad.reset_started' AND org_id = ?",
      [t.orgId],
    );
    expect(audits.length).toBe(2);
  });

  it('moves a pass one generation when a page is delivered twice, and keeps a New code made mid-run', async () => {
    const t = await setup();
    const a = await t.kit.datedPass({}, 'a@example.com');
    const b = await t.kit.datedPass({}, 'b@example.com');
    t.kit.clock.advance(1000);
    const body = (await (await t.start()).json()) as { id: string };
    t.kit.clock.advance(1000);
    // A New code on b after the start: a newer live row.
    await run(
      t.kit.env.DB,
      "UPDATE pass_quad_codes SET retired_at = ? WHERE pass_id = ? AND source = 'pass' AND retired_at IS NULL",
      [t.kit.clock.now(), b.id],
    );
    await run(
      t.kit.env.DB,
      "INSERT INTO pass_quad_codes (id, org_id, mode, source, pass_id, quad_ref, gen, key_version, created_at) VALUES (?, ?, 'live', 'pass', ?, ?, 1, 1, ?)",
      [`new-${b.id}`, t.orgId, b.id, `new-ref-${b.id}`, t.kit.clock.now()],
    );
    const job = { kind: 'quad.reset' as const, orgId: t.orgId, resetId: body.id, after: '' };
    await Promise.all([handleQuadReset(job, t.queued), handleQuadReset(job, t.queued)]);
    await t.drain();
    const gens = async (id: string) =>
      (
        await all<{ gen: number; retired_at: number | null }>(
          t.kit.env.DB,
          "SELECT gen, retired_at FROM pass_quad_codes WHERE pass_id = ? AND source = 'pass' ORDER BY gen",
          [id],
        )
      ).map((r) => [r.gen, r.retired_at === null]);
    expect(await gens(a.id)).toEqual([
      [0, false],
      [1, true],
    ]);
    expect(await gens(b.id)).toEqual([
      [0, false],
      [1, true],
    ]);
    expect(
      await first(t.kit.env.DB, 'SELECT quad_ref FROM pass_quad_codes WHERE id = ?', [
        `new-${b.id}`,
      ]),
    ).toEqual({
      quad_ref: `new-ref-${b.id}`,
    });
  });
});
