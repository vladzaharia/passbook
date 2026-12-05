import { beforeAll, describe, expect, it } from 'vitest';
import { all, first } from '../../platform/db.ts';
import { act, out } from './act-test-fixtures.ts';
import {
  body,
  kit,
  makeHelpSession,
  raise,
  setupActionFixture,
} from './help-raise-test-fixtures.ts';
import { ticketTemplate } from './offline-test-fixtures.ts';
import { seedRolling } from './rolling-test-fixtures.ts';
import { codeOf } from './test-kit.ts';

beforeAll(setupActionFixture);

describe('a refused static code of a rolling pass names no pass', () => {
  it('the scan row keeps the pass; the help request and what the device is sent carry no pass id', async () => {
    const tpl = await ticketTemplate();
    const s = await makeHelpSession({ staffRole: 'door', templateIds: [tpl] });
    const pass = await kit.scanPass(tpl);
    await seedRolling(kit, pass);
    const refused = await out(await act(s.first.headers, codeOf(pass)));
    expect(refused).toMatchObject({ kind: 'refused', reason: 'rolling_static' });
    const row = await first<{ pass_id: string | null; template_id: string | null }>(
      kit.env.DB,
      'SELECT pass_id, template_id FROM scans WHERE id = ?',
      [refused.scanId],
    );
    expect(row).toEqual({ pass_id: pass.id, template_id: tpl });
    const res = await raise(s.first.headers, {
      kind: 'help',
      topic: 'scanner_help',
      scanId: refused.scanId,
    });
    expect(res.status).toBe(200);
    const text = JSON.stringify(await body<unknown>(res));
    expect(text).not.toContain(pass.id);
    const stored = await all<{ pass_id: string | null }>(
      kit.env.DB,
      'SELECT pass_id FROM scan_help_requests WHERE scan_id = ?',
      [refused.scanId],
    );
    expect(stored.length).toBeGreaterThan(0);
    expect(stored.every((r) => r.pass_id === null)).toBe(true);
  });
});
