import { beforeAll, describe, expect, it } from 'vitest';
import { ICON_PNG } from '../passes/pass-test-fixtures.ts';
import { makePng } from '../templates/package/fixtures.ts';
import { action, body } from './action-template-read-race-test-fixtures.ts';
import { genericAssetGrantFor } from './asset-test-fixtures.ts';
import { type ScanKit, setupScanKit } from './test-kit.ts';

let kit: ScanKit;
let template: string;
const art = makePng(8, 8);

beforeAll(async () => {
  kit = await setupScanKit();
  template = await kit.scanTemplate(
    'Print art',
    { actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in' }] },
    { assets: { 'print-front.png': art, 'print-sponsor-1.png': art } },
  );
});

describe('scanner and print art', () => {
  it('keeps print art out of the card asset names', async () => {
    const scanner = await kit.scanner({ templateIds: [template], settings: { flow: 'choose' } });
    const pass = await kit.scanPass(template);
    const ready = await action(kit, scanner.headers, body(kit, pass.id));
    if (!ready.card) throw new Error('Expected a read card');
    expect(ready.card.passView.assetNames).toContain('icon.png');
    for (const name of ['print-front.png', 'print-sponsor-1.png'])
      expect(ready.card.passView.assetNames).not.toContain(name);
  });

  it('refuses print art at the asset route and serves ordinary assets', async () => {
    const scanner = await kit.scanner({ templateIds: [template] });
    const pass = await kit.scanPass(template);
    const grant = await genericAssetGrantFor(kit, scanner, pass.id);
    const get = (name: string) =>
      kit.get(scanner.headers, `/passes/${pass.id}/assets/${name}?g=${grant}`);
    const ok = await get('icon.png');
    expect(ok.status).toBe(200);
    expect(new Uint8Array(await ok.arrayBuffer())).toEqual(ICON_PNG);
    for (const name of ['print-front.png', 'print-sponsor-1.png']) {
      const response = await get(name);
      expect(response.status).toBe(404);
      expect(await response.json()).toMatchObject({ code: 'ASSET_NOT_FOUND' });
    }
  });
});
