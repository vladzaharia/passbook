import { beforeAll, describe, expect, it } from 'vitest';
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
});
