import { beforeAll, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { fakeAuth, linkToken, makeTemplate } from '../../../../test/helpers/index.ts';
import { InMemoryTemplateRegistry } from '../../../passkit/template/in-memory-registry.ts';
import { PRINT_ART_SLOTS } from '../../../passkit/template/paper-assets.ts';
import { createApp } from '../../app.ts';
import { type Kit, setupKit, TINY_PNG } from '../passes/pass-test-fixtures.ts';
import { passImages } from './service.ts';

const ORIGIN = 'https://wallet.test';
let kit: Kit;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  kit = await setupKit({
    template: (id) => {
      const { resolved } = makeTemplate({ id });
      const art = Object.fromEntries(PRINT_ART_SLOTS.map((slot) => [`${slot}.png`, TINY_PNG]));
      const registry = new InMemoryTemplateRegistry();
      return {
        registry,
        resolved: registry.add({
          id,
          orgId: null,
          version: resolved.version,
          manifest: resolved.manifest,
          passJson: resolved.passJson,
          assets: { 'icon.png': TINY_PNG, ...art },
        }),
      };
    },
  });
  app = createApp({ stores: fakeAuth(ORIGIN).stores });
});

const get = (path: string) => app.request(`${ORIGIN}${path}`, {}, kit.env);

describe('print art stays off the holder surfaces', () => {
  it('serves the pass image but not print art', async () => {
    const pass = await kit.pass();
    const token = await linkToken(kit.env, pass);
    const icon = await get(`/p/${token}/assets/icon.png`);
    expect(icon.status).toBe(200);
    await icon.arrayBuffer();
    for (const slot of PRINT_ART_SLOTS)
      await expectProblem(await get(`/p/${token}/assets/${slot}.png`), 404, 'ASSET_NOT_FOUND');
  });

  it('leaves print art out of the page model', async () => {
    const pass = await kit.pass();
    const names = (await passImages(kit.ctx, pass)).map((image) => image.name);
    expect(names).toContain('icon.png');
    expect(names.filter((name) => name.startsWith('print-'))).toEqual([]);
  });
});
