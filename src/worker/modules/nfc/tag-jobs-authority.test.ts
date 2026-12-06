import { beforeAll, describe, expect, it, vi } from 'vitest';
import { Binds } from '../../platform/authority-principal.ts';
import { all, first, run } from '../../platform/db.ts';
import { creatorStands } from './repo-tag-creator.ts';
import { jobRow } from './repo-tag-jobs.ts';
import { writeKit } from './tag-write-test-fixtures.ts';

let k: Awaited<ReturnType<typeof writeKit>>;
beforeAll(async () => {
  k = await writeKit();
});

describe('creator authority in the grant (L1)', () => {
  it('stands while the creator holds it and fails once the key is revoked', async () => {
    const s = await k.staffed('manager');
    const p = await k.f.pass();
    const id = await k.jobFor(s, p.pass.id);
    const job = await jobRow(k.db(), k.f.kit.org.id, 'live', id);
    expect(job).not.toBeNull();
    const probe = async () => {
      const b = new Binds();
      const sql = creatorStands(job!, k.f.kit.clock.now())
        .map((c) => c.ok(b, 'org_mode'))
        .join(' AND ');
      return first(
        k.db(),
        `SELECT 1 AS ok FROM (SELECT ? AS org_id, 'live' AS mode) a WHERE ${sql}`,
        [k.f.kit.org.id, ...b.params],
      );
    };
    expect(await probe()).not.toBeNull();
    await run(k.db(), 'UPDATE api_keys SET revoked_at = ? WHERE id = ?', [
      k.f.kit.clock.now(),
      job!.createdById,
    ]);
    expect(await probe()).toBeNull();
  });
});

describe('rights follow the device now (L2)', () => {
  it('refuses a write on a device set to assign never, after the job was made', async () => {
    const s = await k.staffed('manager');
    const p = await k.f.pass();
    const jobId = await k.jobFor(s, p.pass.id);
    const body = () => ({ idem: k.idem(), read: k.ntag() });
    const ok = await k.f.kit.post(s.headers, `/tag-jobs/${jobId}/tags`, body());
    expect(ok.status).toBe(200);
    await run(
      k.db(),
      'UPDATE scanners SET settings = json_set(settings, \'$.tags\', json(\'{"assign":"never"}\')) WHERE id = ?',
      [s.id],
    );
    const r = await k.f.kit.post(s.headers, `/tag-jobs/${jobId}/tags`, body());
    expect(r.status, await r.clone().text()).toBe(403);
    expect((await k.j(r)).code).toBe('TAG_ASSIGN_FORBIDDEN');
  });
});

describe('the audit names the creator (L3)', () => {
  it('records the job creator as the actor, with the device and job in the detail', async () => {
    const s = await k.staffed('manager');
    const p = await k.f.pass();
    const jobId = await k.jobFor(s, p.pass.id);
    const uid = k.uidOf();
    const start = await k.j(
      await k.f.kit.post(s.headers, `/tag-jobs/${jobId}/tags`, {
        idem: k.idem(),
        read: k.ntag(uid),
      }),
    );
    const done = await k.complete(s, start.id, k.ntag(uid, { ndef: start.payload }));
    expect(done.status, await done.clone().text()).toBe(200);
    const job = await jobRow(k.db(), k.f.kit.org.id, 'live', jobId);
    const rows = await all<{ actor_type: string; actor_id: string; detail: string }>(
      k.db(),
      "SELECT actor_type, actor_id, detail FROM audit_log WHERE action = 'tag.written' ORDER BY rowid DESC LIMIT 1",
    );
    expect(rows[0]).toMatchObject({ actor_type: 'api_key', actor_id: job!.createdById });
    expect(JSON.parse(rows[0]!.detail)).toMatchObject({ scannerId: s.id, jobId });
  });
});

describe('the hold GET does the same reads for every id (L5)', () => {
  it('reads the tag of the job for an unknown id as for a known one', async () => {
    const s = await k.staffed('manager');
    const p = await k.f.pass();
    const count = async (id: string) => {
      const spy = vi.spyOn(k.db(), 'prepare');
      await k.f.kit.get({ ...s.headers, 'x-tag-uid': k.uidOf() }, `/tags/writes/${id}/hold`);
      const n = spy.mock.calls.filter(([q]) => /FROM nfc_tags WHERE id/.test(q)).length;
      spy.mockRestore();
      return n;
    };
    const known = await k.jobFor(s, p.pass.id);
    expect(await count('01900000-0000-7000-8000-000000000000')).toBe(1);
    expect(await count(known)).toBe(1);
  });
});
