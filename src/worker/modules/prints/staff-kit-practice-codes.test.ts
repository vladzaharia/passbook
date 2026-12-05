import { beforeAll, expect, it } from 'vitest';
import { makePass } from '../../../../test/helpers/index.ts';
import { type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { templateCodes } from './staff-kit-practice-session.ts';

let kit: ScanKit;
beforeAll(async () => {
  kit = await setupScanKit();
});

async function passOn(templateId: string, scanCode: string, personaId: string | null) {
  const template = await kit.registry.resolve(templateId);
  const pass = await makePass(kit.fx, { orgId: kit.org.id, template, scanCode });
  return { passId: pass.id, personaId, scanCode };
}

it('prints each template its own code, and none for a template without a kit pass', async () => {
  const a = await kit.scanTemplate('Forms A', {
    actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in' }],
  });
  const b = await kit.scanTemplate('Forms B', {
    actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in' }],
  });
  const c = await kit.scanTemplate('Forms C', {
    actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in' }],
  });
  const passes = [
    await passOn(a, 'CODE-A-0001', null),
    await passOn(b, 'CODE-B-0002', 'p1'),
    await passOn(b, 'CODE-B-SHARED', null),
  ];
  const codes = await templateCodes(kit.ctx, kit.org.id, passes, [a, b, c]);
  expect(codes).toEqual({ [a]: 'CODE-A-0001', [b]: 'CODE-B-SHARED' });
  expect(codes[c]).toBeUndefined();
  expect(await templateCodes(kit.ctx, kit.org.id, [], [a])).toEqual({});
});
