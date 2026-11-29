import { beforeAll, describe, expect, it } from 'vitest';
import { first } from '../../platform/db.ts';
import {
  body,
  claim,
  kit,
  makeHelpSession,
  type Req,
  raised,
  setupActionFixture,
} from './help-raise-test-fixtures.ts';
import { getScanner } from './repo-device.ts';
import { unbindStaff } from './repo-device-staff.ts';
import { STAFF_IDLE_MS } from './staff-binding.ts';

beforeAll(setupActionFixture);

async function claimed() {
  const s = await makeHelpSession({ staffRole: 'door' });
  const answerer = await s.device('scan');
  await s.bind(answerer, 'desk');
  const r = await raised(s.first.headers);
  const c = await body<Req>(await claim(answerer.headers, r.id, r.version));
  expect(c.state).toBe('claimed');
  return { s, answerer, r };
}
const rowOf = (id: string) =>
  first<{
    state: string;
    claimed_by_staff_id: string | null;
    claimed_by_scanner_id: string | null;
  }>(
    kit.env.DB,
    'SELECT state, claimed_by_staff_id, claimed_by_scanner_id FROM scan_help_requests WHERE id = ?',
    [id],
  );

describe('a claimer whose binding ends', () => {
  it('signing out releases the claim', async () => {
    const { answerer, r } = await claimed();
    const row = await getScanner(kit.env.DB, answerer.id);
    if (!row) throw new Error('no scanner');
    await unbindStaff(kit.ctx, row);
    expect(await rowOf(r.id)).toEqual({
      state: 'open',
      claimed_by_staff_id: null,
      claimed_by_scanner_id: null,
    });
  });

  it('the idle lock firing releases the claim', async () => {
    const { s, answerer, r } = await claimed();
    kit.clock.set(kit.clock.now() + STAFF_IDLE_MS + 60_000);
    // the requester's own binding expires too; the next call by the answerer ends its binding
    await kit.get(answerer.headers, '/help?mine=1');
    expect((await rowOf(r.id))?.state).toBe('open');
    expect(s.first.id).not.toBe(answerer.id);
  });
});
