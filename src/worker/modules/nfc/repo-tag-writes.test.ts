import { beforeAll, describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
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
    cols.map((c) => row[c] as string | number | null),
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
