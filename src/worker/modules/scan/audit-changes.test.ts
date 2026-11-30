import { describe, expect, it } from 'vitest';
import { all } from '../../platform/db.ts';
import {
  admin,
  consoleCall,
  create,
  env,
  send,
  setupScannerFixture,
} from './scanners-split-test-fixtures.ts';

setupScannerFixture();

const detailOf = async (action: string, id: string) =>
  JSON.parse(
    (
      await all<{ detail: string }>(
        env.DB,
        'SELECT detail FROM audit_log WHERE action = ? AND target_id = ? ORDER BY rowid DESC',
        [action, id],
      )
    )[0]?.detail ?? '{}',
  ) as { fields?: string[]; changes?: Record<string, [unknown, unknown]> };

describe('scanner rule changes are audited as before and after', () => {
  it('scanner update records settings values, and only those that changed', async () => {
    const { body } = await create({ name: 'Audit door', settings: { lookup: true } });
    const res = await consoleCall('PATCH', `/${body.id}`, {
      name: 'Renamed door',
      settings: { lookup: false, approvals: 'desk', letInAgain: 'never', hardLimit: true },
    });
    expect(res.status).toBe(200);
    const d = await detailOf('scanner.update', body.id);
    expect(d.changes).toMatchObject({
      'settings.lookup': [true, false],
      'settings.approvals': [null, 'desk'],
      'settings.letInAgain': ['anyone', 'never'],
      'settings.hardLimit': [null, true],
    });
    expect(JSON.stringify(d)).not.toContain('Renamed door');
    const again = await consoleCall('PATCH', `/${body.id}`, { settings: { lookup: false } });
    expect(again.status).toBe(200);
    expect((await detailOf('scanner.update', body.id)).changes).toEqual({});
  });

  it('setup update records settings values', async () => {
    const { body } = await create({ name: 'Audit setup', settings: { lookup: true } });
    const res = await send('PATCH', `/api/v1/scan-setups/${body.id}`, admin(), {
      settings: { lookup: false },
    });
    expect(res.status).toBe(200);
    expect((await detailOf('scanner.setup_update', body.id)).changes).toEqual({
      'settings.lookup': [true, false],
    });
  });
});
