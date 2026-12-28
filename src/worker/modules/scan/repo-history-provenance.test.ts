import { expect, it } from 'vitest';
import { makePass } from '../../../../test/helpers/index.ts';
import { all, run } from '../../platform/db.ts';
import { setupKit } from '../passes/pass-test-fixtures.ts';
import { uniqueScanEventIdSql } from './repo-history-provenance.ts';

it('keeps exact event scope and numeric aliases when seeking a history link', async () => {
  const kit = await setupKit();
  const pass = await makePass(kit.fx, {
    orgId: kit.org.id,
    template: kit.template,
    persist: false,
  });
  const id = '01234567-0000-7000-8000-000000000001';
  const links = [id, 'abc', 'abc', 1, '1', 2, 0.25, '0.25', '001', '2.0', null];
  const db = kit.env.DB;
  await run(
    db,
    `INSERT INTO pass_events (id, org_id, pass_id, mode, kind, data, at)
     SELECT 'event-' || key, ?, ?, 'live', 'scan.checked_in', json_object('scanId', value), ?
     FROM json_each(?)`,
    [kit.org.id, pass.id, kit.clock.now(), JSON.stringify(links)],
  );
  const ids = [id, 'abc', '1', '2', '0.25', '001', '2.0', 'absent'];
  const rows = await all<{ id: string; event: string | null }>(
    db,
    `WITH s AS (SELECT CAST(value AS TEXT) AS id, key, ? AS pass_id, ? AS org_id, ? AS mode
                FROM json_each(?))
     SELECT id, ${uniqueScanEventIdSql('s')} AS event FROM s ORDER BY key`,
    [pass.id, kit.org.id, 'live', JSON.stringify(ids)],
  );
  expect(rows).toEqual([
    { id, event: 'event-0' },
    { id: 'abc', event: null },
    { id: '1', event: null },
    { id: '2', event: 'event-5' },
    { id: '0.25', event: null },
    { id: '001', event: 'event-8' },
    { id: '2.0', event: 'event-9' },
    { id: 'absent', event: null },
  ]);
});
