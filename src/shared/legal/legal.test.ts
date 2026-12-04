import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { LEGAL, LEGAL_CURRENT, legalVersion } from './index.ts';
import { parseAudience, renderLegalMain, versionPath } from './render.ts';
import type { LegalDoc } from './types.ts';

/** The content hash of every published version. A published version is a record of what people agreed to. */
const PINNED: Record<string, string> = {
  'terms/2026-12-04': '586e0ea63d6c8a4623c2fb0869d6711a3f13d3e819a0c3f97952788865ec7084',
  'privacy/2026-12-04': 'c54c2724ad6009796cdc344a03c9869623493a76e4e93cc186cf8e5e40dcc8ac',
};

const DOCS: LegalDoc[] = ['terms', 'privacy'];

describe('published versions', () => {
  for (const doc of DOCS)
    for (const v of LEGAL[doc].versions)
      it(`${doc} ${v.date} is unchanged`, () => {
        const hash = createHash('sha256')
          .update(JSON.stringify({ effective: v.effective, note: v.note, content: v.content }))
          .digest('hex');
        expect(
          hash,
          `${doc}/${v.date}.json is published and must not change. Add a new dated version instead: a new file, a new entry in index.ts, a new pin here.`,
        ).toBe(PINNED[`${doc}/${v.date}`]);
      });

  it('pins every version and names a current one that exists', () => {
    for (const doc of DOCS) {
      const m = LEGAL[doc];
      for (const v of m.versions) expect(PINNED[`${doc}/${v.date}`]).toBeTruthy();
      expect(legalVersion(doc, m.current)).toBeDefined();
      expect(LEGAL_CURRENT[doc]).toBe(m.current);
      expect(m.versions.map((v) => v.date)).toEqual(
        [...m.versions.map((v) => v.date)].sort().reverse(),
      );
    }
  });
});

const sectionIds = (html: string) =>
  [...html.matchAll(/<section class="sec [^"]*" id="([^"]+)"/g)].map((m) => m[1]);
const tocIds = (html: string) =>
  [...html.matchAll(/<li data-aud="[^"]*"><a href="#([^"]+)"/g)].map((m) => m[1]);
const render = (doc: LegalDoc, filter: Parameters<typeof renderLegalMain>[2], date?: string) => {
  const m = LEGAL[doc];
  const v = legalVersion(doc, date ?? m.current);
  if (!v) throw new Error('no version');
  return renderLegalMain(m, v, filter);
};

describe('audience filter', () => {
  it('reads known audiences and ignores the rest', () => {
    expect(parseAudience('orgs')).toBe('orgs');
    expect(parseAudience('staff')).toBe('staff');
    expect(parseAudience('holders')).toBe('holders');
    for (const bad of ['everyone', 'x', '', null, undefined, 'ORGS'])
      expect(parseAudience(bad)).toBeNull();
  });

  for (const doc of DOCS) {
    const all = LEGAL[doc].versions[0]?.content.sections ?? [];
    for (const a of ['orgs', 'staff', 'holders'] as const)
      it(`${doc} for ${a}: its sections and everyone's, same numbers, matching contents`, () => {
        const html = render(doc, a);
        const want = all.filter((s) => s.audiences.includes('everyone') || s.audiences.includes(a));
        expect(sectionIds(html)).toEqual(want.map((s) => s.id));
        expect(tocIds(html)).toEqual(want.map((s) => s.id));
        const first = want[0];
        const n = String(all.indexOf(first as never) + 1).padStart(2, '0');
        expect(html).toContain(`<span class="lg-num">${n}</span>`);
        expect(html).toContain(`data-for="${a}" aria-current="true"`);
        expect(html).toContain('data-filtered');
      });

    it(`${doc} unfiltered shows every section and All pressed`, () => {
      const html = render(doc, null);
      expect(sectionIds(html)).toEqual(all.map((s) => s.id));
      expect(tocIds(html)).toEqual(all.map((s) => s.id));
      expect(html).toMatch(/<a class="achip" href="\/[a-z]+" aria-current="true" data-for="">/);
      expect(html).not.toContain('data-filtered');
    });
  }

  it('chips are plain links to ?for=', () => {
    const html = render('terms', null);
    for (const a of ['orgs', 'staff', 'holders']) expect(html).toContain(`href="/terms?for=${a}"`);
  });
});

describe('versions', () => {
  it('the current version has no earlier-version notice', () => {
    expect(render('terms', null)).not.toContain('class="oldbar"');
  });

  it('an earlier version says so and links the current one, filtered or not', () => {
    const m = LEGAL.terms;
    const old = {
      ...(m.versions[0] as (typeof m.versions)[0]),
      date: '2026-10-22',
      effective: 'October 22, 2026',
    };
    const both = { ...m, versions: [...m.versions, old] };
    for (const f of [null, 'staff'] as const) {
      const html = renderLegalMain(both, old, f);
      expect(html).toContain(
        'This is an earlier version, effective October 22, 2026. <a href="/terms">Read the current version.</a>',
      );
      expect(html).toContain('href="/terms/2026-10-22');
    }
    expect(versionPath(both, '2026-10-22')).toBe('/terms/2026-10-22');
    expect(versionPath(both, m.current)).toBe('/terms');
  });

  it('carries no count subtitles', () => {
    for (const doc of DOCS) expect(render(doc, null)).not.toMatch(/\d+ (sections|key points)/);
  });
});
