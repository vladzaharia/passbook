import { describe, expect, it } from 'vitest';
import { normalise } from './guard.ts';
import { layoutScene } from './layout.ts';
import { claimLink, orgSiteLink } from './layout-barcode.ts';
import { CODE, cardWith, drawnInput } from './layout-drawn-fixtures.ts';
import { CAP_URL, LOOKUP, SCAN, SERIAL } from './layout-fixtures.ts';
import type { SceneCode } from './scene.ts';

const slot = (extra: object) => ({
  id: 'bc',
  type: 'barcode',
  symbology: 'qr',
  box: { l: 4, t: 4, w: 40, h: 40 },
  ...extra,
});
const back = (extra: object) => cardWith([], [slot(extra)]);
const codes = (design: ReturnType<typeof back>, over = {}) => {
  const scene = layoutScene(drawnInput(design, over));
  return {
    scene,
    items: (scene.pages[1]?.items ?? []).filter((i): i is SceneCode<string> => i.type === 'code'),
  };
};

describe('barcode links', () => {
  it('org-site accepts a plain https page only', () => {
    expect(orgSiteLink('https://harbour.example/visit')).toBe('https://harbour.example/visit');
    for (const bad of [
      'http://harbour.example',
      'https://u:p@harbour.example',
      'https://harbour.example/?t=1',
      'https://harbour.example:8443/x',
      'https://harbour.example/#x',
      'https://passbook.mobile/p/abcdefgh1234',
      'nope',
      undefined,
    ])
      expect(orgSiteLink(bad)).toBeUndefined();
  });
  it('claim carries only the print code, in the fragment', () => {
    expect(claimLink('https://passbook.mobile/anything?x=1', CODE)).toBe(
      `https://passbook.mobile/a#${CODE}`,
    );
    expect(claimLink('http://passbook.mobile', CODE)).toBeUndefined();
    expect(claimLink('https://passbook.mobile', SCAN)).toBeUndefined();
    expect(claimLink(undefined, CODE)).toBeUndefined();
  });
});

describe('barcode slot', () => {
  it('draws a second code on the 1/300 inch grid, pure ink', () => {
    const { items } = codes(back({ link: 'org-site' }));
    expect(items).toHaveLength(1);
    const c = items[0] as SceneCode<string>;
    expect(c.role).toBe('second');
    expect(c.drawing).toContain('https://harbour.example/visit');
    const dot = 25.4 / 300;
    expect(c.module / dot).toBeCloseTo(Math.round(c.module / dot), 6);
    expect(c.x / dot).toBeCloseTo(Math.round(c.x / dot), 6);
  });

  it('claim draws this print only', () => {
    const { items } = codes(back({ link: 'claim' }));
    expect((items[0] as { drawing: string }).drawing).toBe(`qr:https://passbook.mobile/a#${CODE}`);
  });

  it('draws code 39 upper-case and code 128 as bound', () => {
    const base = drawnInput(back({ link: 'claim' }));
    for (const sym of ['code39', 'code128'] as const) {
      const d = back({ symbology: sym, bind: { field: 'ref' } });
      const { items } = codes(d, { content: { ...base.content, fields: { ref: 'ab-12' } } });
      expect((items[0] as { drawing: string }).drawing).toBe(
        `${sym}:${sym === 'code39' ? 'AB-12' : 'ab-12'}`,
      );
    }
  });

  it('draws nothing on a solo face', () => {
    const solo = (faces: 'front' | 'both') =>
      JSON.stringify(
        layoutScene(
          drawnInput(cardWith([], [slot({ link: 'claim' })], [slot({ link: 'claim' })]), { faces }),
        ),
      );
    expect(solo('both')).toContain('"code"');
    expect(solo('front')).not.toContain('"code"');
  });

  it('reports a link with no target as undrawn, not blank', () => {
    const { scene, items } = codes(back({ link: 'org-site' }), { links: {} });
    expect(items).toHaveLength(0);
    expect(scene.undrawn).toContain('barcode:org-site');
    expect(scene.blanked ?? []).not.toContain('bc');
    const claim = codes(back({ link: 'claim' }), { links: { orgSite: 'https://harbour.example' } });
    expect(claim.scene.undrawn).toContain('barcode:claim');
  });

  it('draws the org site link when the site is given', () => {
    const { scene, items } = codes(back({ link: 'org-site' }));
    expect(items).toHaveLength(1);
    expect(scene.undrawn ?? []).toEqual([]);
  });

  it.each([
    ['lookup', LOOKUP],
    ['scan code', SCAN],
    ['serial', SERIAL],
    ['capability URL', CAP_URL],
  ])('refuses a bound %s and blanks the slot', (_, secret) => {
    const base = drawnInput(back({ link: 'claim' }));
    const d = back({ symbology: 'code128', bind: { field: 'ref' } });
    const { scene, items } = codes(d, { content: { ...base.content, fields: { ref: secret } } });
    expect(items).toHaveLength(0);
    expect(scene.blanked).toContain('bc');
    expect(normalise(JSON.stringify(scene))).not.toContain(normalise(secret));
  });

  it('refuses a capability org-site link and blanks', () => {
    const { scene, items } = codes(back({ link: 'org-site' }), { links: { orgSite: CAP_URL } });
    expect(items).toHaveLength(0);
    expect(scene.blanked).toContain('bc');
  });
});
