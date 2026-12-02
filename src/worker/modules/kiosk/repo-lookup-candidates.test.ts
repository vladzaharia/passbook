import { beforeEach, describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import { type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { keysOfPass } from './lookup-keys.ts';
import { keyedPassIds } from './repo-lookup.ts';

let kit: ScanKit;
let templateId: string;

beforeEach(async () => {
  kit = await setupScanKit();
  templateId = await kit.scanTemplate('Gym', {
    actions: [{ id: 'enter', label: 'Check in', kind: 'check_in' }],
  });
});

describe('find me candidates', () => {
  it('counts only passes that can be shown toward the candidate limit', async () => {
    const email = 'repeat@example.com';
    const old = [];
    for (let i = 0; i < 10; i++)
      old.push(await kit.scanPass(templateId, {}, { holderEmail: email }));
    const current = await kit.scanPass(templateId, {}, { holderEmail: email });
    for (const p of old)
      await run(kit.env.DB, 'UPDATE passes SET removed_at = 1 WHERE id = ?', [p.id]);
    const [key] = await keysOfPass(kit.env, {
      id: current.id,
      orgId: current.orgId,
      mode: current.mode,
      status: current.status,
      removedAt: current.removedAt,
      holderEmail: current.holderEmail,
      personalization: current.personalization,
    });
    const ids = await keyedPassIds(
      kit.env.DB,
      current.orgId,
      current.mode,
      'email',
      key?.key ?? '',
    );
    expect(ids).toEqual([current.id]);
  });
});
