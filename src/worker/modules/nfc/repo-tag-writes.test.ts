import { beforeAll, describe, expect, it } from 'vitest';
import { makeOrg } from '../../../../test/helpers/index.ts';
import { first, run, type SqlValue } from '../../platform/db.ts';
import { writeById } from './repo-tag-writes.ts';
import { writeKit } from './tag-write-test-fixtures.ts';

let k: Awaited<ReturnType<typeof writeKit>>;
let n = 0;
beforeAll(async () => {
  k = await writeKit();
});

const hex = (i: number) => i.toString(16).padStart(64, '0');

/** A raw insert: the columns a start sets, with the ones under test as `over`. */
async function insert(over: Record<string, unknown> = {}) {
  const i = ++n;
  const row: Record<string, unknown> = {
    id: `w-${i}`,
    org_id: k.f.kit.org.id,
    mode: 'live',
    state: 'started',
    tier: 'basic',
    lock: 'none',
    actor_type: 'scanner',
    actor_key: `scanner:s-${i}`,
    tag_ref: hex(i),
    hint: 'ABCD',
    pass_id: null,
    scope: null,
    idem_key: `idem-${i}-abcdefgh`,
    created_at: 1,
    updated_at: 1,
    expires_at: 2,
    ...over,
  };
  const cols = Object.keys(row);
  await run(
    k.db(),
    `INSERT INTO nfc_tag_writes (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
    cols.map((c) => row[c] as SqlValue),
  );
  return row.id as string;
}

const refused = async (over: Record<string, unknown>, text: string) => {
  await expect(insert(over)).rejects.toThrow(text);
};

describe('a write with no pass', () => {
  it('inserts with a null pass and a null scope and reads back as null', async () => {
    const id = await insert();
    const row = await writeById(k.db(), k.f.kit.org.id, 'live', id);
    expect(row).toMatchObject({ passId: null, scope: null, state: 'started' });
  });

  it('refuses a pass without a scope and a scope without a pass', async () => {
    const p = await k.f.pass();
    await refused({ pass_id: p.pass.id }, 'CHECK');
    await refused({ scope: 'pass' }, 'CHECK');
  });

  it('still checks the state of every row', async () => {
    await refused({ state: 'completed' }, 'write_state');
    await refused({ binding_id: 'b-1' }, 'write_state');
    await refused({ refusal: 'TAG_HOLDER_CHANGED' }, 'write_state');
    await refused({ lock_applied: 'none' }, 'CHECK');
  });

  it('still checks a pass when there is one', async () => {
    const p = await k.f.pass();
    const id = await insert({ pass_id: p.pass.id, scope: 'pass' });
    expect(await writeById(k.db(), k.f.kit.org.id, 'live', id)).toMatchObject({
      passId: p.pass.id,
      scope: 'pass',
    });
    await refused({ pass_id: 'missing-pass', scope: 'pass' }, 'write_pass');
    const other = await k.f.otherScanner();
    expect(other.id).toBeTruthy();
    await run(k.db(), 'UPDATE passes SET deleted_at = 1 WHERE id = ?', [p.pass.id]);
    await refused({ pass_id: p.pass.id, scope: 'pass' }, 'write_pass');
  });
});

describe('job_id', () => {
  it('is stored on insert and never changes', async () => {
    // The insert trigger (tag jobs migration) needs the job to exist in the same org and mode.
    const scanner = await k.staffed('manager');
    await run(
      k.db(),
      `INSERT INTO nfc_tag_jobs (id, org_id, mode, kind, state, scanner_id, created_by_type, created_by_id,
         created_by_name, creator_epoch, lock, target_count, created_at)
       VALUES ('job-1', ?, 'live', 'spares', 'pending', ?, 'user', 'u', '', '{}', 'none', 1, 1)`,
      [k.f.kit.org.id, scanner.id],
    );
    const id = await insert({ job_id: 'job-1' });
    const stored = await first<{ job_id: string | null }>(
      k.db(),
      'SELECT job_id FROM nfc_tag_writes WHERE id = ?',
      [id],
    );
    expect(stored?.job_id).toBe('job-1');
    await expect(
      run(k.db(), "UPDATE nfc_tag_writes SET job_id = 'job-2' WHERE id = ?", [id]),
    ).rejects.toThrow('write_fixed');
    await expect(
      run(k.db(), 'UPDATE nfc_tag_writes SET job_id = NULL WHERE id = ?', [id]),
    ).rejects.toThrow('write_fixed');
  });

  it('is null for a row that names no job', async () => {
    const id = await insert();
    const stored = await first<{ job_id: string | null }>(
      k.db(),
      'SELECT job_id FROM nfc_tag_writes WHERE id = ?',
      [id],
    );
    expect(stored?.job_id).toBeNull();
    await expect(
      run(k.db(), "UPDATE nfc_tag_writes SET job_id = 'job-3' WHERE id = ?", [id]),
    ).rejects.toThrow('write_fixed');
  });
});

const seal = () => ({
  kek_version: 1,
  iv: new Uint8Array(12),
  wrapped_dek: new Uint8Array(60),
  ciphertext: new Uint8Array(22),
});

describe('the seal belongs to a password write', () => {
  it('refuses an open row with a seal and no password lock, and a password lock with no seal', async () => {
    await refused({ lock: 'none', ...seal() }, 'CHECK');
    await refused({ lock: 'permanent', ...seal() }, 'CHECK');
    await refused({ lock: 'password' }, 'CHECK');
    await insert({ lock: 'password', ...seal() });
  });

  it('lets a closed password row lose its seal', async () => {
    const id = await insert({ lock: 'password', ...seal() });
    await run(k.db(), "UPDATE nfc_tag_writes SET state = 'aborted', updated_at = 3 WHERE id = ?", [
      id,
    ]);
    await run(
      k.db(),
      'UPDATE nfc_tag_writes SET kek_version = NULL, iv = NULL, wrapped_dek = NULL, ciphertext = NULL WHERE id = ?',
      [id],
    );
    expect(await writeById(k.db(), k.f.kit.org.id, 'live', id)).toMatchObject({ password: null });
  });
});

type Staff = Awaited<ReturnType<typeof k.staffed>>;

/** A tag that a first write completed, and a second write open on it with `lock` planned. */
async function openOnWrittenTag(s: Staff, lock?: string) {
  const p = await k.f.pass();
  const uid = k.uidOf();
  const first1 = await k.j<{ id: string; payload: object }>(
    await k.start(s, p.pass.id, k.ntag(uid)),
  );
  const done = await k.complete(s, first1.id, k.ntag(uid, { ndef: first1.payload }), 'none');
  expect(done.status, await done.clone().text()).toBe(200);
  const tag = await first<{ tag_id: string }>(
    k.db(),
    'SELECT tag_id FROM nfc_tag_writes WHERE id = ?',
    [first1.id],
  );
  k.f.kit.clock.advance(1000);
  const open = await k.j<{ id: string }>(
    await k.start(s, p.pass.id, k.ntag(uid), lock ? { lock } : {}),
  );
  return { first: first1.id, open: open.id, tagId: tag?.tag_id ?? '' };
}

describe('lock_applied', () => {
  it('is set by the completion and never changes after', async () => {
    const mgr = await k.staffed('manager');
    const w = await openOnWrittenTag(mgr);
    expect(
      await first(k.db(), 'SELECT lock_applied FROM nfc_tag_writes WHERE id = ?', [w.first]),
    ).toEqual({
      lock_applied: 'none',
    });
    for (const v of ["'password'", 'NULL'])
      await expect(
        run(k.db(), `UPDATE nfc_tag_writes SET lock_applied = ${v} WHERE id = ?`, [w.first]),
      ).rejects.toThrow('write_fixed');
  });

  it('is required to complete and refused on an open row', async () => {
    const mgr = await k.staffed('manager');
    const w = await openOnWrittenTag(mgr);
    await expect(
      run(k.db(), "UPDATE nfc_tag_writes SET state = 'completed', tag_id = ? WHERE id = ?", [
        w.tagId,
        w.open,
      ]),
    ).rejects.toThrow('CHECK');
    await expect(
      run(
        k.db(),
        "UPDATE nfc_tag_writes SET state = 'aborted', lock_applied = 'none' WHERE id = ?",
        [w.open],
      ),
    ).rejects.toThrow('CHECK');
  });

  it('refuses a lock above the planned one', async () => {
    const mgr = await k.staffed('manager');
    const plain = await openOnWrittenTag(mgr);
    const complete = (w: { open: string; tagId: string }, applied: string) =>
      run(
        k.db(),
        'UPDATE nfc_tag_writes SET state = ?, tag_id = ?, lock_applied = ? WHERE id = ?',
        ['completed', w.tagId, applied, w.open],
      );
    await expect(complete(plain, 'password')).rejects.toThrow('CHECK');
    const planned = await openOnWrittenTag(mgr, 'password');
    await expect(complete(planned, 'permanent')).rejects.toThrow('CHECK');
    await complete(planned, 'none');
  });
});

describe('the start key is per org', () => {
  it('refuses a repeat in one org and mode, and allows it in another org or mode', async () => {
    const over = { actor_key: 'scanner:shared', idem_key: 'idem-shared-abcdefgh' };
    await insert(over);
    await refused(over, 'UNIQUE');
    await insert({ ...over, mode: 'test' });
    const other = await makeOrg(k.f.kit.fx);
    await insert({ ...over, org_id: other.id });
  });
});
