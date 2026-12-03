import { beforeAll, describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import { scannerActor, withRole } from './actor.ts';
import { assertLiveFeatures } from './live-features.ts';
import { customScreenTemplate } from './repo-custom-screens.ts';
import { getScanner } from './repo-device.ts';
import { candidateById } from './repo-lookup.ts';
import { readScannerScope } from './repo-scope.ts';
import { foundOf } from './resolve.ts';
import { proofedScanActor, type ScanKit, setupScanKit } from './test-kit.ts';

let kit: ScanKit;
beforeAll(async () => {
  kit = await setupScanKit();
});

const setPlan = (preset: string) =>
  run(kit.env.DB, 'UPDATE org_entitlements SET preset = ? WHERE org_id = ?', [preset, kit.org.id]);

const customTemplate = () =>
  kit.scanTemplate('Custom screen', {
    actions: [{ id: 'enter', label: 'Enter', kind: 'check_in' }],
    display: { v: 1, photo: { minRole: 'desk' }, header: {} },
  } as never);

async function customOf(mode: 'live' | 'test') {
  const templateId = await customTemplate();
  const pass = await kit.scanPass(templateId);
  const scanner = await kit.scanner({ templateIds: [templateId] });
  const row = await getScanner(kit.env.DB, scanner.id);
  const candidate = await candidateById(kit.env.DB, kit.org.id, pass.id);
  if (!row || !candidate) throw new Error('Missing fixture');
  const scope = await readScannerScope(kit.env.DB, row, null);
  const actor = withRole(
    await proofedScanActor(kit.ctx, scannerActor(kit.ctx, row, mode, 'cookie', scope)),
    null,
  );
  return (await foundOf(kit.ctx, candidate, actor))?.scan.display;
}

describe('scanning.displayCustom when a screen resolves', () => {
  it('Live falls back to the default display without the entitlement, with no error', async () => {
    await setPlan('standard');
    expect(await customOf('live')).toBeUndefined();
  });

  it('Live keeps the custom display on a plan with it', async () => {
    await setPlan('business');
    expect(await customOf('live')).toBeDefined();
  });
});

describe('Go live with a custom screen', () => {
  it('adds scanning.displayCustom to the re-check when a template carries one', async () => {
    await setPlan('standard');
    await customTemplate();
    expect(await customScreenTemplate(kit.env.DB, kit.org.id)).toBe('Custom screen');
    const err = await assertLiveFeatures(kit.ctx, kit.org.id, [
      { key: 'scanning.displayCustom' },
    ]).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toMatchObject({ code: 'FEATURE_NOT_INCLUDED' });
    await setPlan('business');
    expect(
      await assertLiveFeatures(kit.ctx, kit.org.id, [{ key: 'scanning.displayCustom' }]),
    ).toBeInstanceOf(Array);
  });
});
