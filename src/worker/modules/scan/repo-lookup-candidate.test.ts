import { beforeAll, describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import { candidateById } from './repo-lookup.ts';
import { type ScanKit, setupScanKit } from './test-kit.ts';

let kit: ScanKit;
let template: string;
beforeAll(async () => {
  kit = await setupScanKit();
  template = await kit.scanTemplate('Candidate rules', {
    actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in' }],
  });
});

describe('candidate check-in rules', () => {
  it('reads a pass whose stored rules parse', async () => {
    const p = await kit.scanPass(template);
    await run(
      kit.env.DB,
      'INSERT INTO pass_check_in (pass_id, org_id, rules, updated_at) VALUES (?, ?, ?, ?)',
      [p.id, p.orgId, '{"mode":"single"}', kit.clock.now()],
    );
    const found = await candidateById(kit.env.DB, p.orgId, p.id);
    expect(found?.checkInRules).toMatchObject({ mode: 'single' });
  });

  it('treats a pass whose stored rules do not parse as no candidate', async () => {
    const p = await kit.scanPass(template);
    await run(
      kit.env.DB,
      'INSERT INTO pass_check_in (pass_id, org_id, rules, updated_at) VALUES (?, ?, ?, ?)',
      [p.id, p.orgId, '{"mode":"nonsense"}', kit.clock.now()],
    );
    expect(await candidateById(kit.env.DB, p.orgId, p.id)).toBeNull();
  });
});
