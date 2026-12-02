import { beforeAll, describe, expect, it } from 'vitest';
import { first } from '../../platform/db.ts';
import { act, CHECK_IN, kit, out, setupActionFixture } from './act-test-fixtures.ts';
import { codeOf, key } from './test-kit.ts';

beforeAll(setupActionFixture);

describe('acting on a picked pass', () => {
  it('is refused where lookup is off, and admits where lookup is on', async () => {
    const t = await kit.scanTemplate('Picked pass', { actions: [CHECK_IN] });
    const off = await kit.scanner({
      templateIds: [t],
      settings: { roleWithoutSignIn: 'desk', lookup: false },
    });
    const on = await kit.scanner({
      templateIds: [t],
      settings: { roleWithoutSignIn: 'desk', lookup: true },
    });
    const pass = await kit.scanPass(t);
    const picked = { passId: pass.id, method: 'manual' };
    const refused = await act(off.headers, picked);
    expect(refused.status).toBe(403);
    expect(((await refused.json()) as { code: string }).code).toBe('SCAN_LOOKUP_DISABLED');
    const resolved = await kit.post(off.headers, '/resolve', {
      input: picked,
      clientTs: kit.clock.now(),
      idempotencyKey: key(),
    });
    expect(resolved.status).toBe(403);
    // the scanned code still works on the scanner with lookup off
    expect((await out(await act(off.headers, codeOf(pass)))).kind).toBe('ok');
    const admitted = await act(on.headers, picked);
    expect(admitted.status).toBe(200);
  });

  it('refuses a pass id outside the scanner scope and records no scan', async () => {
    const inScope = await kit.scanTemplate('Picked in scope', { actions: [CHECK_IN] });
    const other = await kit.scanTemplate('Picked out of scope', { actions: [CHECK_IN] });
    const scanner = await kit.scanner({
      templateIds: [inScope],
      settings: { roleWithoutSignIn: 'desk', lookup: true },
    });
    const outside = await kit.scanPass(other);
    const res = await act(scanner.headers, { passId: outside.id, method: 'manual' });
    expect(res.status).toBe(200);
    expect(await out(res)).toMatchObject({ kind: 'refused', reason: 'not_accepted' });
    const row = await first<{ n: number }>(
      kit.env.DB,
      'SELECT COUNT(*) AS n FROM scans WHERE pass_id = ?',
      [outside.id],
    );
    expect(row?.n).toBe(0);
    const inside = await kit.scanPass(inScope);
    expect(
      (await out(await act(scanner.headers, { passId: inside.id, method: 'manual' }))).kind,
    ).toBe('ok');
  });
});
