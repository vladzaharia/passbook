import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { setAtRest } from '../../../../test/helpers/at-rest.ts';
import { all, run } from '../../platform/db.ts';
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
import { setupCodeKit } from './scan-code-test-kit.ts';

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
        const pass = await make({ scanCode: PLANTED }).catch(() => null);
        expect(pass?.scanCode).not.toBe(PLANTED);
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
        await createPassFromConnection(jobCtxOf(kit), {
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
          externalRef: 'sync-ref-planted',
          fields: mapped as never,
          holderEmail: null,
          sendEmail: false,
        }).catch(() => null);
        expect(await holders(kit)).toEqual([]);
      });

      it('is ignored in a bulk import column mapped to scanCode', async () => {
        setAtRest({ column });
        const h = imports;
        const csv = `Name,Points,Email,Id,Code\nAda,1,ada@example.test,r1,${PLANTED}\n`;
        const d = await h
          .draft(
            csv,
            plan({ mapping: { memberName: { from: '/Name' }, scanCode: { from: '/Code' } } }),
          )
          .catch(() => null);
        if (d) {
          await h.commit(d.id);
          await h.runWorkflow(d.id);
        }
        expect(await holders(h.kit)).toEqual([]);
      });

      it('is ignored in a credential transfer request carrying a scanCode', async () => {
        setAtRest({ column });
        const { kit } = code;
        const pass = await kit.pass();
        const expected = await getHolderPass(kit.env.DB, pass.id, null);
        if (!expected) throw new Error('Missing holder source');
        await startCredentialTransfer(
          jobCtxOf(kit),
          { type: 'system', id: null },
          pass.id,
          { holderEmail: 'next@example.test', ownerUserId: null, scanCode: PLANTED } as never,
          null,
          { kind: 'tenant-holder', expected },
        ).catch(() => null);
        expect(await holders(kit)).toEqual([]);
      });
    });
  }
});
