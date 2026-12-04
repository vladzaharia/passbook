import { beforeEach, describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import { type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { pairKiosk } from './lookup-test-fixtures.ts';

let kit: ScanKit;
let templateId: string;
let kiosk: Record<string, string>;

beforeEach(async () => {
  kit = await setupScanKit();
  templateId = await kit.scanTemplate('Gym', {
    actions: [{ id: 'enter', label: 'Check in', kind: 'check_in' }],
  });
  kiosk = (await pairKiosk(kit, templateId)).headers;
});

async function accept(passId: string, role: 'self' | 'guardian') {
  const [agreement, version] = [kit.fx.ids.id(), kit.fx.ids.id()];
  const orgId = kit.org.id;
  await run(
    kit.env.DB,
    "INSERT INTO scan_agreements (id, org_id, mode, kind, title, minors, created_at, updated_at) VALUES (?, ?, 'live', 'waiver', 'W', 'guardian', 1, 1)",
    [agreement, orgId],
  );
  await run(
    kit.env.DB,
    "INSERT INTO scan_agreement_versions (id, agreement_id, org_id, mode, version, title, body, created_at, published_at) VALUES (?, ?, ?, 'live', 1, 'W', 'b', 1, 1)",
    [version, agreement, orgId],
  );
  await run(
    kit.env.DB,
    `INSERT INTO scan_agreement_acceptances (id, org_id, mode, pass_id, version_id, accepted_at, signer_role, typed_name, minor_name)
     VALUES (?, ?, 'live', ?, ?, 1, ?, 'Pat', ?)`,
    [kit.fx.ids.id(), orgId, passId, version, role, role === 'guardian' ? 'Kid' : null],
  );
}

const find = (value: string) =>
  kit
    .post(kiosk, '/kiosk/lookup', { kind: 'email', value })
    .then((r) => r.json() as Promise<{ screen: string; rows?: { firstName: string }[] }>);

describe('find me and minors', () => {
  it('lists a self-signed pass and never one that carries a guardian acceptance', async () => {
    const adult = await kit.scanPass(
      templateId,
      { firstName: 'Anna' },
      { holderEmail: 'fam@example.com' },
    );
    const family = await kit.scanPass(
      templateId,
      { firstName: 'Pat' },
      { holderEmail: 'fam@example.com' },
    );
    await accept(adult.id, 'self');
    await accept(family.id, 'guardian');
    const view = await find('fam@example.com');
    expect(view.screen).toBe('choose');
    expect(view.rows?.map((r) => r.firstName)).toEqual(['Anna']);
  });

  it('answers see the desk when only a guardian pass matches', async () => {
    const family = await kit.scanPass(
      templateId,
      { firstName: 'Pat' },
      { holderEmail: 'solo@example.com' },
    );
    await accept(family.id, 'guardian');
    const view = await find('solo@example.com');
    expect(view.screen).toBe('see_desk');
    expect(JSON.stringify(view)).not.toContain('Kid');
  });
});
