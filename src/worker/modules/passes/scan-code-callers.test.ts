import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { setAtRest } from '../../../../test/helpers/at-rest.ts';
import { all, first, run } from '../../platform/db.ts';
import { sha256Hex } from '../../platform/ids.ts';
import { applyMapping } from '../connections/mapping.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { getHolderPass } from '../holders/repo.ts';
import { requireApprovedRelease } from '../templates/releases.ts';
import { createPassFromConnection } from './connection-passes-create.ts';
import { ensureCredentialRefKeyset } from './credential-keyset.ts';
import { startCredentialTransfer } from './credential-transfer.ts';
import { plan, setupImportHarness } from './import-test-fixtures.ts';
import type { Kit } from './pass-test-fixtures.ts';
import { setupCodeKit } from './scan-code-test-fixtures.ts';

/** A well-formed scan code that a caller supplies; no pass may end up holding it. */
const PLANTED = 'QQQQQQQQQQQQQQQQQQQQQQQQQQ';

let code: Awaited<ReturnType<typeof setupCodeKit>>;
let imports: Awaited<ReturnType<typeof setupImportHarness>>;
beforeAll(async () => {
  code = await setupCodeKit();
  imports = await setupImportHarness();
});
afterEach(() => setAtRest());

async function holders(kit: Kit) {
  const digest = await sha256Hex(PLANTED);
  return all<{ id: string }>(
    kit.env.DB,
    `SELECT id FROM passes WHERE scan_code IN (?, ?)
     UNION SELECT pass_id FROM pass_versions WHERE pass_json LIKE ?`,
    [PLANTED, digest, `%${PLANTED}%`],
  );
}

describe('a caller-chosen scan code, switches off and on', () => {
  for (const column of [false, true]) {
    describe(column ? 'column on' : 'column off', () => {
      it('is ignored in a personalization field named scanCode', async () => {
        setAtRest({ column });
        const { kit, make } = code;
        const pass = await make({ scanCode: PLANTED });
        expect(pass.scanCode).toMatch(/^[A-Z2-7]{26}$/);
        expect(pass.scanCode).not.toBe(PLANTED);
        expect(await holders(kit)).toEqual([]);
      });

      it('is ignored in a connector field mapped to scanCode', async () => {
        setAtRest({ column });
        const { kit } = code;
        const mapped = applyMapping(
          { memberName: { from: 'name' }, scanCode: { from: 'code' } },
          { name: 'Synced', code: PLANTED },
        );
        const connectionId = kit.fx.ids.id();
        const externalRef = `sync-ref-planted-${column}`;
        await run(
          kit.env.DB,
          `INSERT INTO connections (id, org_id, connector_type, name, generation, created_at, updated_at)
           VALUES (?, ?, 'demo', 'c', 1, 1, 1)`,
          [connectionId, kit.org.id],
        );
        const release = await requireApprovedRelease(
          kit.ctx,
          kit.template.id,
          kit.org.id,
          'live',
          'apple',
        );
        const created = await createPassFromConnection(jobCtxOf(kit), {
          orgId: kit.org.id,
          templateId: kit.template.id,
          expectedRelease: {
            id: release.id,
            generation: release.generation,
            version: release.version,
          },
          mode: 'live',
          generation: 1,
          expectedConnectionMode: 'poll',
          credentialKeysetCommitment: await ensureCredentialRefKeyset(kit.env.DB, kit.env),
          connectionId,
          externalRef,
          fields: mapped as never,
          holderEmail: null,
          sendEmail: false,
        });
        const rows = await all<{ id: string }>(
          kit.env.DB,
          'SELECT id FROM passes WHERE connection_id = ? AND external_ref = ?',
          [connectionId, externalRef],
        );
        expect(rows).toEqual([{ id: created.passId }]);
        expect(await holders(kit)).toEqual([]);
      });

      it('is refused in a bulk import column mapped to scanCode', async () => {
        setAtRest({ column });
        const h = imports;
        const csv = `Name,Points,Email,Id,Code\nAda,1,ada@example.test,r1,${PLANTED}\n`;
        await expect(
          h.draft(
            csv,
            plan({ mapping: { memberName: { from: '/Name' }, scanCode: { from: '/Code' } } }),
          ),
        ).rejects.toThrow(/IMPORT_PLAN_INVALID.*mapping\.scanCode/);
        expect(await holders(h.kit)).toEqual([]);
      });

      it('is ignored in a credential transfer request carrying a scanCode', async () => {
        setAtRest({ column });
        const { kit } = code;
        const pass = await kit.pass();
        const expected = await getHolderPass(kit.env.DB, pass.id, null);
        if (!expected) throw new Error('Missing holder source');
        const started = await startCredentialTransfer(
          jobCtxOf(kit),
          { type: 'system', id: null },
          pass.id,
          { holderEmail: 'next@example.test', ownerUserId: null, scanCode: PLANTED } as never,
          null,
          { kind: 'tenant-holder', expected },
        );
        const row = await first<{ pass_id: string }>(
          kit.env.DB,
          'SELECT pass_id FROM pass_credential_transfers WHERE id = ?',
          [started.transferId],
        );
        expect(row?.pass_id).toBe(pass.id);
        expect(await holders(kit)).toEqual([]);
      });
    });
  }
});
