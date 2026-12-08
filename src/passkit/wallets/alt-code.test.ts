import { beforeAll, describe, expect, it } from 'vitest';
import { planPass } from '../build.ts';
import { bakedBehaviors, loadBaked } from '../template/baked-fixtures.ts';
import { FIXTURE_IDENTITY } from '../testing/fixture-identity.ts';
import type { SigningMaterial, TemplateManifest } from '../types.ts';
import { googleCompiler } from './google/compilers.ts';
import { compile as compileSamsung } from './samsung/fixtures.ts';
import { resolveWalletView } from './view.ts';
import { NOW } from './view-fixtures.ts';

const CODE = 'QZME3Y2KAULK36GZDWE6IP2VE4';
const QUAD = 'K3M7 R2PX';
const SLUG = 'starter-store-card';

let loaded: Awaited<ReturnType<typeof loadBaked>>;
beforeAll(async () => {
  loaded = await loadBaked(SLUG);
}, 120_000);

function plan(alt: string, quadCode?: string) {
  const { template, registry } = loaded;
  const manifest = {
    ...template.manifest,
    bindings: [
      ...template.manifest.bindings,
      { to: { barcode: 0, prop: 'message' }, value: '{{pass.scanCode}}' },
      { to: { barcode: 0, prop: 'altText' }, value: alt },
    ],
  } as TemplateManifest;
  const withAlt = { ...template, manifest };
  const planned = planPass({
    template: withAlt,
    registry,
    input: manifest.sample,
    server: {
      serial: 'SERIAL',
      authToken: 'a'.repeat(32),
      webServiceURL: 'https://wallet.example/wallet',
      organizationName: 'PassBook',
      identity: FIXTURE_IDENTITY,
      scanCode: CODE,
      ...(quadCode ? { quadCode } : {}),
    },
    signing: {} as SigningMaterial,
    behaviors: bakedBehaviors,
    now: NOW,
  });
  const view = resolveWalletView(planned, manifest, {
    now: NOW,
    timeZone: 'UTC',
    locales: ['en'],
    input: manifest.sample,
    assets: template.assets,
    assetUrl: (name: string) => `https://img.example/${name}`,
  });
  return { planned, view };
}

const altsOf = (value: unknown): string[] => {
  const found: string[] = [];
  const walk = (node: unknown): void => {
    if (!node || typeof node !== 'object') return;
    for (const [key, child] of Object.entries(node)) {
      if (/alt/i.test(key) && typeof child === 'string') found.push(child);
      else walk(child);
    }
  };
  walk(value);
  return found;
};

describe('barcode alt text never carries the full scan code', () => {
  for (const alt of ['{{pass.scanCode}}', 'Code: {{pass.scanCode}}']) {
    it(`Apple, Google and Samsung show the typed code for "${alt}"`, () => {
      const { planned, view } = plan(alt, QUAD);
      const expected = alt.replace('{{pass.scanCode}}', QUAD);
      expect(planned.passJson.barcodes?.[0]?.altText).toBe(expected);
      const google = googleCompiler.compile(view, { now: NOW, omit: [] });
      const samsung = compileSamsung(view);
      for (const out of [google, samsung]) {
        const alts = altsOf(out);
        expect(alts.join('|')).not.toContain(CODE);
      }
      expect(altsOf(google).some((a) => a.includes(QUAD))).toBe(true);
    });

    it(`drops the alt text of "${alt}" when the pass has no QuadCode`, () => {
      const { planned, view } = plan(alt);
      expect(planned.passJson.barcodes?.[0]).not.toHaveProperty('altText');
      for (const out of [
        googleCompiler.compile(view, { now: NOW, omit: [] }),
        compileSamsung(view),
      ])
        expect(altsOf(out).join('|')).not.toContain(CODE);
    });
  }
});
