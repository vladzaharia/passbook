import { beforeAll, describe, expect, it } from 'vitest';
import { TEST_NOW } from '../../../../test/helpers/index.ts';
import {
  actorFor,
  kit,
  setupMissIntegration,
  templateId,
} from './miss-integration-test-fixtures.ts';
import { type IdentifyLedgerRow, recordIdentify } from './repo-identify.ts';
import { key } from './test-kit.ts';

beforeAll(setupMissIntegration);

const rowOf = (idempotencyKey: string, inputHash: string): IdentifyLedgerRow => ({
  id: kit.ctx.ids.ordered(TEST_NOW),
  at: TEST_NOW,
  outcome: 'not_found',
  reason: 'not_found',
  passId: null,
  templateId: null,
  method: 'camera',
  via: 'scan',
  rollingStep: null,
  rollingChannel: null,
  rollingHandleRef: null,
  notesShown: 0,
  recentShown: 0,
  idempotencyKey,
  inputHash,
});

describe('recordIdentify on one key', () => {
  it('lets the loser of a race answer with the winner row for the same input, and refuses another', async () => {
    const scanner = await kit.scanner({ templateIds: [templateId] });
    const actor = await actorFor(scanner.id);
    const k = key();
    const winner = await recordIdentify(kit.ctx, actor, rowOf(k, 'hash-a'));
    const loser = await recordIdentify(kit.ctx, actor, rowOf(k, 'hash-a'));
    expect(loser).toEqual(winner);
    await expect(recordIdentify(kit.ctx, actor, rowOf(k, 'hash-b'))).rejects.toMatchObject({
      code: 'IDENTIFY_KEY_REUSED',
    });
  });
});
