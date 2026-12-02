import { beforeEach, describe, expect, it } from 'vitest';
import { first } from '../../platform/db.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ScanActor } from '../scan/guard.ts';
import { type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { issueHandles, spendHandles } from './handles.ts';
import { pairKiosk } from './lookup-test-fixtures.ts';

let kit: ScanKit;
let actor: ScanActor;
let passId: string;

beforeEach(async () => {
  kit = await setupScanKit();
  const templateId = await kit.scanTemplate('Gym', {
    actions: [{ id: 'enter', label: 'Check in', kind: 'check_in' }],
  });
  const device = await pairKiosk(kit, templateId);
  passId = (await kit.scanPass(templateId, { firstName: 'Anna' })).id;
  actor = { orgId: kit.org.id, mode: 'live', scanner: { id: device.id } } as unknown as ScanActor;
});

const used = async (token: string) =>
  (
    await first<{ used_at: number | null }>(
      kit.env.DB,
      'SELECT used_at FROM scan_kiosk_handles WHERE token_hash = ?',
      [await sha256Hex(token)],
    )
  )?.used_at ?? null;

describe('handle purposes', () => {
  it.each([
    ['find', ['leave'], ['find']],
    ['leave', ['find'], ['leave']],
    ['find', ['staff', 'admit'], ['find']],
  ] as const)(
    'a %s handle is refused outside its purpose and spent only by it',
    async (purpose, wrong, right) => {
      const ctx = kit.ctx;
      const [token = ''] = await issueHandles(ctx, actor, [{ passId, purpose }]);
      expect(await spendHandles(ctx, actor, [token], wrong)).toBeNull();
      expect(await used(token)).toBeNull();
      expect(await spendHandles(ctx, actor, [token], right)).toHaveLength(1);
      expect(await spendHandles(ctx, actor, [token], right)).toBeNull();
    },
  );
});
