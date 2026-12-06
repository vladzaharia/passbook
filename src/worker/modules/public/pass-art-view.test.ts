import { beforeAll, describe, expect, it } from 'vitest';
import { linkToken, makeTemplate } from '../../../../test/helpers/index.ts';
import type { TemplateManifest } from '../../../passkit/types.ts';
import { createApp } from '../../app.ts';
import { type Kit, setupKit, TINY_PNG } from '../passes/pass-test-fixtures.ts';
import { makePng } from '../templates/package/fixtures.ts';

const ORIGIN = 'https://wallet.test';
const BASE_2X = makePng(716, 896);
const BASE_3X = makePng(1074, 1344);
let kit: Kit;

beforeAll(async () => {
  kit = await setupKit({
    template: (id) => {
      const base = makeTemplate({ id });
      const manifest = {
        ...base.resolved.manifest,
        art: {
          v: 1,
          layers: [
            {
              kind: 'photo',
              box: { x: 0, y: 0, w: 358, h: 304 },
              mask: { kind: 'rect', fade: { bottom: 120 } },
              treatment: 'natural',
              fallback: { kind: 'initials', input: 'memberName' },
            },
          ],
        },
      } as unknown as TemplateManifest;
      const resolved = base.registry.add({
        id,
        version: 'v1',
        manifest,
        passJson: {
          ...base.resolved.passJson,
          posterGeneric: { primaryFields: [{ key: 'name', label: 'Member', value: '' }] },
        } as never,
        assets: { 'icon.png': TINY_PNG, 'artwork@2x.png': BASE_2X, 'artwork@3x.png': BASE_3X },
      });
      return { resolved, registry: base.registry };
    },
  });
});

const get = (path: string) => createApp().request(`${ORIGIN}${path}`, {}, kit.env);

describe('composed artwork on the pass page', () => {
  it('serves the composed artwork, not the template file, and lists it', async () => {
    const pass = await kit.pass();
    const token = await linkToken(kit.env, pass);
    for (const name of ['artwork@2x.png', 'artwork@3x.png']) {
      const res = await get(`/p/${token}/assets/${name}`);
      expect(res.status).toBe(200);
      const bytes = new Uint8Array(await res.arrayBuffer());
      expect([...bytes.slice(1, 4)]).toEqual([0x50, 0x4e, 0x47]);
      expect(bytes).not.toEqual(name === 'artwork@2x.png' ? BASE_2X : BASE_3X);
    }
    const page = await (await get(`/p/${token}`)).text();
    expect(page).toContain(`/p/${token}/assets/artwork@2x.png?v=`);
  });
});
