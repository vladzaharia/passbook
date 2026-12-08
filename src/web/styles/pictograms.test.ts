import { existsSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { resolveTheme } from '../../../tools/lib/css-tokens.ts';
import { readSources, tokenSheet } from '../../../tools/lib/ssr-tokens.ts';
import {
  LUCIDE_PICTOGRAMS,
  LUCIDE_SMALL,
  PICTOGRAM_MARK_CSS,
  PICTOGRAM_PRINT,
  PICTOGRAMS,
  type PictogramName,
} from '../../generated/pictograms.ts';

/** staff-training §5.3: every name the set lists, custom or lucide. */
const SET = {
  custom: [
    'verdict-in',
    'verdict-decide',
    'verdict-no',
    'verdict-hold',
    'verdict-checking',
    'scan-scene',
    'hold-up',
    'tilt',
    'open-pass',
    'hand-holding',
    'hand-pointing',
    'form-wallet',
    'form-email-nocode',
    'form-page',
    'form-card',
    'form-paper',
    'form-tag',
    'dead-phone',
    'cracked-screen',
    'someone-elses',
    'group-one-pass',
    'group-separate',
    'child',
    're-entry',
    'other-org',
    'voided',
    'no-manager',
    'full',
    'lost-tag',
    'kiosk',
    'desk',
    'this-way-90',
    'this-way-45',
  ],
  lucide: Object.keys(LUCIDE_PICTOGRAMS),
};
const FILLS = /^verdict-(?!.*-print$)/;

describe('pictogram set', () => {
  it('has a drawing for every custom name and no stray files', () => {
    for (const n of SET.custom as PictogramName[]) expect(PICTOGRAMS, n).toHaveProperty(n);
    const extra = Object.keys(PICTOGRAMS).filter(
      (n) => !SET.custom.includes(n) && !/-print$/.test(n),
    );
    expect(extra).toEqual([]);
    expect(readdirSync('assets/pictograms').length).toBe(Object.keys(PICTOGRAMS).length);
  });

  it('maps every non-custom name to a real lucide icon', () => {
    for (const [name, icon] of [
      ...Object.entries(LUCIDE_PICTOGRAMS),
      ...Object.entries(LUCIDE_SMALL),
    ]) {
      expect(
        existsSync(`node_modules/lucide-react/dist/esm/icons/${icon}.mjs`),
        `${name} -> ${icon}`,
      ).toBe(true);
    }
    for (const n of SET.lucide) expect(SET.custom).not.toContain(n);
  });

  for (const [name, svg] of Object.entries(PICTOGRAMS)) {
    it(`${name} is a well-formed drawing on its grid`, () => {
      expect(svg.startsWith('<svg ') && svg.endsWith('</svg>')).toBe(true);
      expect(svg).not.toMatch(/<text|<tspan|<image|<style|<script/);
      const grid = /viewBox="0 0 (24|48) \1"/.exec(svg)?.[1];
      expect(grid, 'viewBox').toBeDefined();
      expect(svg).toContain(`stroke-width="${grid === '24' ? 2 : 3}"`);
      expect(svg).toContain('stroke-linecap="round"');
      expect(svg).toContain('stroke-linejoin="round"');
      expect(svg).toContain('stroke="currentColor"');
      expect(svg.match(/<svg [^>]*>/)?.[0]).toContain('aria-hidden="true" focusable="false"');
      expect(svg.match(/<svg [^>]*>/)?.[0]).toContain('fill="none"');
      const body = svg.slice(svg.indexOf('>') + 1);
      if (FILLS.test(name)) {
        expect(body).toContain('fill="currentColor"');
      } else expect(body).not.toMatch(/fill="(?!none)/);
      // Numbers stay inside the grid.
      for (const m of svg.matchAll(/(?:cx|cy)="([\d.]+)"/g)) {
        expect(Number(m[1])).toBeLessThanOrEqual(Number(grid));
      }
    });
  }

  it('keeps a -print file only where it differs from its screen twin, and never fills it', () => {
    const prints = Object.keys(PICTOGRAMS).filter((n) => n.endsWith('-print'));
    expect(prints.sort()).toEqual(['verdict-decide-print', 'verdict-hold-print']);
    for (const n of prints) {
      const twin = n.replace(/-print$/, '') as PictogramName;
      expect(PICTOGRAMS[n as PictogramName], n).not.toBe(PICTOGRAMS[twin]);
      expect(PICTOGRAMS[n as PictogramName], n).not.toMatch(/fill="(?!none)|fill-opacity/);
    }
    for (const [verdict, print] of Object.entries(PICTOGRAM_PRINT)) {
      expect(PICTOGRAMS, verdict).toHaveProperty(print);
    }
    expect(PICTOGRAM_PRINT['verdict-no']).toBe('verdict-no');
  });

  it('draws the phone on one master (24 x 38, radius 4, full-width bezel lines)', () => {
    for (const n of ['dead-phone', 'hand-holding']) {
      expect(PICTOGRAMS[n as keyof typeof PICTOGRAMS], n).toContain(
        '<rect x="12" y="5" width="24" height="38" rx="4"/><path d="M12 12h24M12 36h24"/>',
      );
    }
    for (const n of ['hold-up', 'cracked-screen', 'scan-scene']) {
      const svg = PICTOGRAMS[n as keyof typeof PICTOGRAMS];
      expect(svg, n).toMatch(/<rect x="\d+" y="5" width="24" height="38" rx="4"\/>/);
      expect(svg, n).not.toContain('rotate(');
    }
    expect(PICTOGRAMS['hold-up']).not.toContain('h.01');
    // Tilt turns the same body about 20 degrees, with the arrow clear of it.
    expect(PICTOGRAMS.tilt).toContain(
      'rotate(-20 18 24)"><rect x="6" y="5" width="24" height="38" rx="4"/>',
    );
    // Pocketed or in an envelope scene the phone shrinks but keeps the ratio and bezels.
    for (const n of ['open-pass', 'form-wallet']) {
      expect(PICTOGRAMS[n as keyof typeof PICTOGRAMS], n).toMatch(
        /rx="3\.5"\/><path d="M\d+ \d+h1[78]M/,
      );
    }
  });
});

// Non-text contrast of the verdict shapes in light and dark, in greyscale and under deuteranopia.
type Rgb = [number, number, number];
const hex = (v: string): Rgb => {
  const n = Number.parseInt(v.trim().slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const lin = (c: number) => {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
const lum = ([r, g, b]: Rgb) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
const ratio = (a: Rgb, b: Rgb) => {
  const [hi = 0, lo = 0] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const grey = (c: Rgb): Rgb => {
  const y = Math.round(lum(c) ** (1 / 2.2) * 255);
  return [y, y, y];
};
/** Machado et al. 2009, deuteranopia severity 1, applied in linear light. */
const deutan = ([r, g, b]: Rgb): Rgb => {
  const [lr, lg, lb] = [lin(r), lin(g), lin(b)];
  const out = [
    0.367322 * lr + 0.860646 * lg - 0.227968 * lb,
    0.280085 * lr + 0.672501 * lg + 0.047413 * lb,
    -0.01182 * lr + 0.04294 * lg + 0.968881 * lb,
  ].map((v) => Math.round(255 * Math.min(1, Math.max(0, v)) ** (1 / 2.2)));
  return out as Rgb;
};
const SIMS = { colour: (c: Rgb) => c, greyscale: grey, deuteranopia: deutan } as const;
const THEMES = [
  ['light', { system: 'light', attr: 'light' }, '#ffffff'],
  ['dark', { system: 'dark', attr: 'dark' }, null],
] as const;
const rules = tokenSheet(readSources(process.cwd()));

describe('verdict shape contrast', () => {
  it('defines the mark variable as white on light and the page colour on dark', () => {
    const dark = resolveTheme(rules, { system: 'dark', attr: 'dark' } as never).get(
      '--pk-surface-page',
    );
    expect(PICTOGRAM_MARK_CSS).toContain('--pictogram-mark:#fff');
    expect(PICTOGRAM_MARK_CSS.toLowerCase()).toContain(`--pictogram-mark:${dark?.toLowerCase()}`);
  });

  for (const [theme, env, markLight] of THEMES) {
    const tokens = resolveTheme(rules, env as never);
    const get = (t: string) => hex(tokens.get(t) ?? '#000000');
    const page = get('--pk-surface-page');
    // The mark is white on light; on dark the tones are light, so the mark is the page colour.
    const mark = markLight ? hex(markLight) : page;
    for (const [simName, sim] of Object.entries(SIMS)) {
      it(`keeps shape against the page and mark against the shape at 3:1 (${theme}, ${simName})`, () => {
        for (const tone of ['ok', 'heads-up', 'refused', 'system']) {
          const shape = get(`--pk-tone-${tone}`);
          expect(ratio(sim(shape), sim(page)), `${tone} shape`).toBeGreaterThanOrEqual(3);
          expect(ratio(sim(shape), sim(mark)), `${tone} mark`).toBeGreaterThanOrEqual(3);
        }
      });
    }
  }
});

describe('colour independence', () => {
  it('draws every pictogram in currentColor only, so no meaning rides on a hue', () => {
    for (const [name, svg] of Object.entries(PICTOGRAMS)) {
      const bare = svg.replaceAll(/var\(--pictogram-(?:mark|halo),#fff\)/g, 'currentColor');
      expect(bare, name).not.toMatch(
        /#[0-9a-f]{3,8}\b|rgb\(|hsl\(|oklch\(|stroke="(?!currentColor|none)/i,
      );
    }
  });

  it('tells the four verdicts apart by silhouette, so greyscale and deuteranopia lose nothing', () => {
    const body = (n: PictogramName) => PICTOGRAMS[n].slice(PICTOGRAMS[n].indexOf('>') + 1);
    const shapes = ['verdict-in', 'verdict-decide', 'verdict-no', 'verdict-hold'] as const;
    expect(new Set(shapes.map(body)).size).toBe(shapes.length);
    const outline = (n: PictogramName) =>
      /<(circle|path|rect)[^>]*fill="currentColor"/.exec(body(n))?.[1];
    expect(outline('verdict-in')).toBe('circle');
    expect(outline('verdict-hold')).toBe('rect');
    expect(outline('verdict-decide')).toBe('path');
    expect(outline('verdict-no')).toBe('path');
  });
});

describe('distinct drawings', () => {
  it('shares no identical drawing body between two pictograms', () => {
    const seen = new Map<string, string>();
    for (const [name, svg] of Object.entries(PICTOGRAMS)) {
      const body = svg.slice(svg.indexOf('>') + 1);
      expect(seen.get(body), `${name} duplicates ${seen.get(body)}`).toBeUndefined();
      seen.set(body, name);
    }
  });

  it('keeps the kiosk portrait, unlike the landscape monitor it must not read as', () => {
    expect(PICTOGRAMS.kiosk).toContain('<rect x="6" y="2" width="12" height="14"');
  });
});
