import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../app.ts';
import { first, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { setupTenantTestAuth, type TenantTestAuth } from '../passes/tenant-test-fixtures.ts';
import { ACCESS, accessTemplate } from '../scan/access-test-fixtures.ts';
import { kit, setupActionFixture } from '../scan/act-test-fixtures.ts';
import { ORIGIN } from '../scan/test-kit.ts';
import { claimLease, releaseLease } from './erase-grants.ts';
import { runErase, sweepErasures } from './jobs.ts';
import { subjectKeyOf } from './service.ts';

let fake: TenantTestAuth;
let tpl: string;
const db = () => kit.env.DB;
const org = () => kit.org.id;
const who = (n: string) => `${n}-${org().slice(-6)}@example.test`;

beforeAll(async () => {
  await setupActionFixture();
  tpl = await accessTemplate(ACCESS);
  fake = await setupTenantTestAuth(kit);
});

/** An approved erasure for `person`; `seed` runs after their pass exists and before the job does. */
async function approved(person: string, seed: () => Promise<void> = async () => {}) {
  await kit.scanPass(tpl, { plan: 'guest' }, { holderEmail: person });
  await seed();
  const app = createApp({ stores: fake.stores, clock: kit.clock });
  const send = (path: string, body: unknown) =>
    Promise.resolve(
      app.request(
        `${ORIGIN}/api/v1${path}?orgId=${org()}`,
        {
          method: 'POST',
          headers: { ...fake.admin(), 'content-type': 'application/json' },
          body: JSON.stringify(body),
        },
        kit.env,
      ),
    );
  const made = (await (
    await send('/data-requests', {
      kind: 'erasure',
      contactEmail: person,
      verifiedBy: 'in_person',
      note: 'asked',
    })
  ).json()) as { id: string; rowVersion: number };
  await send(`/data-requests/${made.id}/approve`, { rowVersion: made.rowVersion });
  return made.id;
}

const has = async (sql: string, ...p: (string | number)[]) =>
  (await first<{ n: number }>(db(), `SELECT count(*) AS n FROM ${sql}`, p))?.n === 1;

describe('outbox rows by lease', () => {
  it('leaves a send that holds its lease and clears one whose lease ran out', async () => {
    const person = who('lease');
    const row = (n: string, leaseEnds: number) =>
      run(
        db(),
        "INSERT INTO outbox (id, org_id, kind, payload, state, available_at, created_at, enqueued_at) VALUES (?, ?, 'email', ?, 'processing', ?, 1, 1)",
        [`ob-${n}-${org()}`, org(), JSON.stringify({ to: person }), leaseEnds],
      );
    const id = await approved(person, async () => {
      await row('live', kit.clock.now() + 600_000);
      await row('dead', 1);
    });
    await runErase(jobCtxOf(kit), id);
    const payload = async (n: string) =>
      (
        await first<{ payload: string }>(db(), 'SELECT payload FROM outbox WHERE id = ?', [
          `ob-${n}-${org()}`,
        ])
      )?.payload;
    expect(await payload('dead')).toBe('{}');
    expect(await payload('live')).toContain(person);
    expect(
      await first(db(), "SELECT 1 FROM data_requests WHERE id = ? AND state = 'done'", [id]),
    ).toBeNull();
  });
});

describe('needles', () => {
  it('finds the address in upper case, quoted, URL-encoded, and not inside a longer one', async () => {
    const person = who('needle');
    const log = (n: string, path: string, query: string | null, body: string | null) =>
      run(
        db(),
        "INSERT INTO request_log (id, org_id, mode, request_id, method, path, query, request_body, has_bodies, status, duration_ms, at) VALUES (?, ?, 'test', 'r', 'GET', ?, ?, ?, 1, 200, 1, 1)",
        [`n-${n}-${org()}`, org(), path, query, body],
      );
    const id = await approved(person, async () => {
      await log('upper', `/x/${person.toUpperCase()}`, null, null);
      await log('json', '/y', null, JSON.stringify({ email: person }));
      await log('encoded', '/z', `to=${encodeURIComponent(person)}`, null);
      await log('longer', `/x/${person}.au`, null, null);
    });
    await runErase(jobCtxOf(kit), id);
    const there = (n: string) => has('request_log WHERE id = ?', `n-${n}-${org()}`);
    expect(await there('upper')).toBe(false);
    expect(await there('json')).toBe(false);
    expect(await there('encoded')).toBe(false);
    expect(await there('longer')).toBe(true);
  });
});

describe('the erase lease', () => {
  it('lets only the run that holds a lease clear it', async () => {
    const id = await approved(who('holder'));
    await run(db(), 'UPDATE data_requests SET erase_lease_until = NULL WHERE id = ?', [id]);
    const ctx = jobCtxOf(kit);
    const mine = await claimLease(ctx, org(), id);
    expect(mine).not.toBeNull();
    // This run's lease ran out and a newer run claimed the request.
    const newer = (mine ?? 0) + 900_000;
    await run(db(), 'UPDATE data_requests SET erase_lease_until = ? WHERE id = ?', [newer, id]);
    await releaseLease(ctx, org(), id, mine ?? 0);
    const held = await first<{ l: number | null }>(
      db(),
      'SELECT erase_lease_until AS l FROM data_requests WHERE id = ?',
      [id],
    );
    expect(held?.l).toBe(newer);
    await releaseLease(ctx, org(), id, newer);
    expect(
      (
        await first<{ l: number | null }>(
          db(),
          'SELECT erase_lease_until AS l FROM data_requests WHERE id = ?',
          [id],
        )
      )?.l,
    ).toBeNull();
  });
});

describe('exports', () => {
  it('drops the export file of an erased person with the scrub', async () => {
    const person = who('export');
    const key = `exports/${org()}/scrub-${org()}.json`;
    const id = await approved(person, async () => {
      await kit.env.BUCKET.put(key, 'x');
      await run(
        db(),
        `INSERT INTO data_requests (id, org_id, kind, state, subject_key, verified_by, export_key, created_at, due_at, closed_at, row_version)
         VALUES (?, ?, 'export', 'done', ?, 'in_person', ?, 1, 2, 1, 1)`,
        [`ex-${org()}`, org(), await subjectKeyOf(kit.env, `${org()}|email:${person}`), key],
      );
    });
    await runErase(jobCtxOf(kit), id);
    expect(await kit.env.BUCKET.head(key)).toBeNull();
    expect(await has('data_requests WHERE id = ? AND export_key IS NULL', `ex-${org()}`)).toBe(
      true,
    );
  });

  it("does not drop another person's export through a request that carries their subject key", async () => {
    const person = who('own-key');
    const other = who('bystander');
    const key = `exports/${org()}/bystander.json`;
    await kit.env.BUCKET.put(key, 'x');
    const bystander = await subjectKeyOf(kit.env, `${org()}|email:${other}`);
    await run(
      db(),
      `INSERT INTO data_requests (id, org_id, kind, state, subject_key, verified_by, export_key, created_at, due_at, closed_at, row_version)
       VALUES (?, ?, 'export', 'done', ?, 'in_person', ?, 1, 2, 1, 1)`,
      [`by-${org()}`, org(), bystander, key],
    );
    const id = await approved(person);
    const user = await first<{ id: string }>(db(), 'SELECT id FROM users LIMIT 1', []);
    await run(db(), 'UPDATE data_requests SET user_id = ?, subject_key = ? WHERE id = ?', [
      user?.id ?? null,
      bystander,
      id,
    ]);
    await runErase(jobCtxOf(kit), id);
    expect(await kit.env.BUCKET.head(key)).not.toBeNull();
  });

  it('keeps sweeping erasures when the export expiry fails, and logs it with a code', async () => {
    const id = await approved(who('sweep'));
    await run(db(), 'UPDATE data_requests SET erase_lease_until = 1 WHERE id = ?', [id]);
    const key = `exports/${org()}/sweep.json`;
    await kit.env.BUCKET.put(key, 'x');
    await run(
      db(),
      `INSERT INTO data_requests (id, org_id, kind, state, subject_key, verified_by, export_key, created_at, due_at, closed_at, row_version)
       VALUES (?, ?, 'export', 'done', 'sk', 'in_person', ?, 1, 2, 1, 1)`,
      [`sw-${org()}`, org(), key],
    );
    const ctx = { ...jobCtxOf(kit), clock: { now: () => 30 * 86_400_000 + 15 * 60_000 } } as never;
    const del = vi.spyOn(kit.env.BUCKET, 'delete').mockRejectedValue(new Error('r2'));
    const logged = vi.spyOn((ctx as { log: { error: (...a: unknown[]) => void } }).log, 'error');
    kit.queue.sent.length = 0;
    try {
      await sweepErasures(ctx);
    } finally {
      del.mockRestore();
    }
    expect(kit.queue.sent.some((m) => (m as { requestId?: string }).requestId === id)).toBe(true);
    expect(logged).toHaveBeenCalledWith(
      'data_request.export_expire_failed',
      expect.objectContaining({ code: 'DATA_REQUEST_EXPORT' }),
    );
  });
});

describe('help notes', () => {
  it('deletes the notes of the erased holder\'s help requests and keeps other requests\' notes', async () => {
    const person = who('helpnote');
    const seedHelp = (id: string, passId: string | null) =>
      run(
        db(),
        `INSERT INTO scan_help_requests (id, org_id, mode, session_id, requester_scanner_id, kind, topic, needs, pass_id, raised_at, expires_at, idempotency_key)
         VALUES (?, ?, 'live', 's', 'sc', 'approval', 'act', 'desk', ?, 1, 2, ?)`,
        [id, org(), passId, id],
      );
    const seedNote = (id: string, requestId: string) =>
      run(
        db(),
        "INSERT INTO scan_help_notes (id, org_id, request_id, at, body, idempotency_key) VALUES (?, ?, ?, 1, 'free text', ?)",
        [id, org(), requestId, id],
      );
    const mine = `hr-mine-${org()}`;
    const other = `hr-other-${org()}`;
    const id = await approved(person, async () => {
      const pass = await first<{ id: string }>(
        db(),
        'SELECT id FROM passes WHERE org_id = ? AND holder_email = ?',
        [org(), person],
      );
      await seedHelp(mine, pass?.id ?? null);
      await seedHelp(other, null);
      await seedNote(`hn-mine-${org()}`, mine);
      await seedNote(`hn-other-${org()}`, other);
    });
    await runErase(jobCtxOf(kit), id);
    expect(await has('scan_help_notes WHERE id = ?', `hn-mine-${org()}`)).toBe(false);
    expect(await has('scan_help_notes WHERE id = ?', `hn-other-${org()}`)).toBe(true);
    expect(await has('scan_help_requests WHERE id = ? AND pass_id IS NULL', mine)).toBe(true);
  });
});
