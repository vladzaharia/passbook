import { expect, it, vi } from 'vitest';
import {
  ScanBatchRequestSchema,
  ScanBatchResultSchema,
  ScanRosterSchema,
} from '../../../shared/contracts/scan-session.ts';
import type { DeviceCapture } from '../../../shared/credential-device-test-fixtures.ts';
import { first } from '../../platform/db.ts';
import { keysetFixture } from '../nfc/keysets-test-fixtures.ts';
import { syncBatch } from './batch.ts';
import { credentialFixture } from './credential-roster-test-fixtures.ts';
import { rosterFor, scopeKeyOf } from './roster.ts';

it.each([false, true])(
  'round trips one sealed Basic decision after a lost acknowledgement with standalone=%s',
  async (standalone) => {
    // Load the browser fixture through Vitest without requiring DOM globals in the Worker build.
    const { capture } = await vi.importActual<{ capture: DeviceCapture }>(
      '../../../web/scan/offline/credential-device-test-fixtures.ts',
    );
    const { ctx, actor, pass, readback } = await credentialFixture(
      await keysetFixture(),
      standalone,
    );
    const page = ScanRosterSchema.parse(await rosterFor(ctx, actor, null, null));
    const receipts: Awaited<ReturnType<typeof syncBatch>>['items'] = [];
    const id = ctx.ids.id();
    await capture({
      page,
      readback,
      id,
      clock: () => ctx.clock.now(),
      scope: { scannerId: actor.actor.id, orgId: actor.orgId, scopeKey: scopeKeyOf(actor) },
      batch: async (body) => {
        const result = ScanBatchResultSchema.parse(
          await syncBatch(ctx, actor, ScanBatchRequestSchema.parse(body)),
        );
        receipts.push(...result.items);
        return result;
      },
    });
    expect(receipts).toHaveLength(2);
    expect(receipts[0]).toMatchObject({
      idempotencyKey: id,
      tag: { disposition: 'verified', sequence: 1 },
    });
    expect(receipts[1]).toEqual(receipts[0]);
    for (const query of [
      'SELECT count(*) AS n FROM scans WHERE pass_id=?',
      'SELECT count(*) AS n FROM scan_gates WHERE pass_id=?',
      'SELECT count(*) AS n FROM scan_presence WHERE pass_id=?',
    ])
      expect(await first(ctx.env.DB, query, [pass.id])).toEqual({ n: 0 });
  },
);
