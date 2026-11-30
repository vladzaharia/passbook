import { beforeAll, describe, expect, it } from 'vitest';
import { first } from '../../platform/db.ts';
import { kit } from './act-test-fixtures.ts';
import { makeHelpSession, raised, setupActionFixture } from './help-raise-test-fixtures.ts';
import { transitionHelp } from './repo-help-transition.ts';

beforeAll(setupActionFixture);

describe('a transition read in time and written after the request lapsed', () => {
  it('does not land from open or claimed, only the expiry itself does', async () => {
    const s = await makeHelpSession({ staffRole: 'door' });
    const r = await raised(s.first.headers);
    const row = await first<{
      org_id: string;
      mode: 'live' | 'test';
      expires_at: number;
      version: number;
    }>(kit.env.DB, 'SELECT org_id, mode, expires_at, version FROM scan_help_requests WHERE id=?', [
      r.id,
    ]);
    if (!row) throw new Error('no row');
    const at = { orgId: row.org_id, mode: row.mode, id: r.id, version: row.version };
    const late = row.expires_at + 1;
    expect(
      await transitionHelp(
        kit.env.DB,
        { ...at, from: ['open', 'claimed'], now: late },
        { state: 'canceled' },
      ),
    ).toBe(false);
    expect(
      await transitionHelp(
        kit.env.DB,
        { ...at, from: ['open', 'claimed'], now: row.expires_at - 1 },
        { state: 'claimed' },
      ),
    ).toBe(true);
    expect(
      await transitionHelp(
        kit.env.DB,
        { ...at, version: row.version + 1, from: ['claimed'], now: null },
        { state: 'expired' },
      ),
    ).toBe(true);
  });
});
