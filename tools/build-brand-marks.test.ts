import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { brandMarksCss, brandMarksTs, composeBrandMarks } from './build-brand-marks.ts';

const root = resolve(import.meta.dirname, '..');
const brands = composeBrandMarks(root);
const { marks } = brands;

describe('brand marks', () => {
  it('has the eleven brands and TrueTag pair as its own entry', () => {
    expect(Object.keys(marks).sort()).toEqual(
      [
        'askbuddy',
        'autoup',
        'badgein',
        'lobby',
        'livecode',
        'marquee',
        'montage',
        'passprint',
        'quadcode',
        'rehearsal',
        'tag',
        'truetag',
      ].sort(),
    );
    expect(marks.tag?.name).toBe('Tag');
  });

  it('gives every drawn brand a mark, mono, small form and ticket', () => {
    for (const [id, m] of Object.entries(marks)) {
      expect(m.ticket, id).toContain('viewBox="0 0 48 48"');
      expect(m.ticketMono, id).toContain('<mask');
      if (m.kind === 'buddy') continue;
      for (const part of [m.mark, m.mono, m.small])
        expect(part, id).toContain('viewBox="0 0 24 24"');
    }
    expect(marks.askbuddy?.mark).toBeNull();
  });

  it('strips fixed size and labels from the root only', () => {
    for (const [id, m] of Object.entries(marks))
      for (const svg of [m.mark, m.mono, m.small, m.ticket, m.ticketMono]) {
        const rootTag = svg?.match(/^<svg[^>]*>/)?.[0] ?? '';
        expect(rootTag, id).not.toMatch(/ (width|height|role|aria-label)=/);
      }
    expect(marks.quadcode?.ticketMono).toContain('width="48"');
  });

  it('paints only from the foil variables, ink and currentColor', () => {
    for (const [id, m] of Object.entries(marks))
      for (const svg of [m.mark, m.small])
        expect(svg ?? '', id).not.toMatch(/<(mask|clipPath|style|linearGradient)/);
  });

  it('keeps brands.json and foils.json in step', () => {
    const source = JSON.parse(readFileSync(resolve(root, 'assets/brands/brands.json'), 'utf8')) as {
      brands: { id: string; foil: { light: string[]; dark: string[] } }[];
    };
    for (const b of source.brands) {
      expect(brands.foils[b.id]?.light.stops, b.id).toEqual(b.foil.light);
      expect(brands.foils[b.id]?.dark.stops, b.id).toEqual(b.foil.dark);
    }
  });

  it('writes light, dark and system-dark foils for every brand', () => {
    const css = brandMarksCss(brands);
    expect(css).toContain('[data-theme="dark"]');
    expect(css).toContain('prefers-color-scheme: dark');
    for (const id of Object.keys(marks)) {
      expect(css, id).toContain(`--brand-${id}-f1:`);
      expect(css, id).toContain(`[data-brand="${id}"]`);
    }
    expect(css).toContain('--tag-face: var(--brand-tag-face)');
  });

  it('matches the committed generated files', () => {
    expect(readFileSync(resolve(root, 'src/generated/brand-marks.ts'), 'utf8')).toBe(
      brandMarksTs(brands),
    );
    expect(readFileSync(resolve(root, 'src/generated/brand-marks.css'), 'utf8')).toBe(
      brandMarksCss(brands),
    );
  });
});
