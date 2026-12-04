import { setLimit } from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';
import { type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { pairKiosk } from './lookup-test-fixtures.ts';
import { PNG } from './signature-test-fixtures.ts';

export const SIGNED = btoa(String.fromCharCode(...PNG));
export const details = {
  firstName: 'Zelda',
  lastName: 'Quartermain',
  email: 'Zelda.Q@Example.com',
};

/** A paired walk-in kiosk with one guardian-capable agreement, for the walk-in security tests. */
export async function setupWalkIn() {
  const kit: ScanKit = await setupScanKit();
  await setLimit(kit.env.DB, kit.org.id, 'scanning.kioskWalkIn', 1);
  const templateId = await kit.scanTemplate('Walk-in', {
    actions: [{ id: 'enter', label: 'Check in', kind: 'check_in' }],
  });
  let seq = 0;
  async function seedAgreement(minors: 'none' | 'guardian' = 'guardian') {
    const [agreement, version] = [kit.fx.ids.id(), kit.fx.ids.id()];
    await run(
      kit.env.DB,
      "INSERT INTO scan_agreements (id, org_id, mode, kind, title, minors, created_at, updated_at) VALUES (?, ?, 'live', 'waiver', 'W', ?, 1, 1)",
      [agreement, kit.org.id, minors],
    );
    await run(
      kit.env.DB,
      "INSERT INTO scan_agreement_versions (id, agreement_id, org_id, mode, version, title, body, created_at, published_at) VALUES (?, ?, ?, 'live', 1, 'W', 'b', 1, 1)",
      [version, agreement, kit.org.id],
    );
    return { agreement, version };
  }
  const agreement = await seedAgreement();
  let lastId = '';
  async function pair(
    agreementIds: string[] = [agreement.agreement],
    options: object = {},
    walkInOver: object = {},
  ) {
    const paired = await pairKiosk(
      kit,
      templateId,
      {
        entries: { pass: true, findMe: true, code: false, walkIn: true, leaving: true },
        walkIn: {
          templateId,
          fields: [
            { key: 'firstName', required: true },
            { key: 'lastName', required: true },
            { key: 'email', required: true },
          ],
          agreementIds,
          emailHost: false,
          handoff: 'qr',
          ...walkInOver,
        },
      },
      options,
    );
    lastId = paired.id;
    return paired.headers;
  }
  const body = (over: Record<string, unknown> = {}) => ({
    details,
    acceptances: [
      {
        versionId: agreement.version,
        signerRole: 'self',
        typedName: 'Zelda Quartermain',
        signature: SIGNED,
      },
    ],
    idempotencyKey: `walk-in-key-${++seq}`,
    ...over,
  });
  const count = async (table: string) =>
    (await first<{ n: number }>(kit.env.DB, `SELECT COUNT(*) AS n FROM ${table}`))?.n ?? 0;
  const objects = async () => (await kit.env.BUCKET.list({ prefix: 'orgs/' })).objects.length;
  const state = async () => [
    await count('passes'),
    await count('scan_agreement_acceptances'),
    await objects(),
  ];
  const codeOf = async (res: Response) => ((await res.json()) as { code?: string }).code;
  return {
    kit,
    scannerId: () => lastId,
    templateId,
    agreement,
    seedAgreement,
    pair,
    body,
    state,
    count,
    codeOf,
  };
}
