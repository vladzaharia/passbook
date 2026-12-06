import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { brandMarksCss, brandMarksFiles, composeBrandMarks } from './build-brand-marks.ts';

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
      for (const part of [m.mark, m.mono, m.small])
        expect(part, id).toContain('viewBox="0 0 24 24"');
    }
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
    const files = brandMarksFiles(brands);
    for (const [file, text] of Object.entries(files))
      expect(readFileSync(resolve(root, 'src/generated', file), 'utf8'), file).toBe(text);
    const onDisk = readdirSync(resolve(root, 'src/generated/brand-marks')).map(
      (f) => `brand-marks/${f}`,
    );
    expect(onDisk.sort()).toEqual(
      Object.keys(files)
        .filter((f) => f !== 'brand-marks.ts')
        .sort(),
    );
    expect(readFileSync(resolve(root, 'src/generated/brand-marks.css'), 'utf8')).toBe(
      brandMarksCss(brands),
    );
  });
});

describe('brand marks against the designer files', () => {
  const dir = resolve(root, 'assets/brands/svg');
  const source = JSON.parse(readFileSync(resolve(root, 'assets/brands/brands.json'), 'utf8')) as {
    brands: { id: string; [k: string]: unknown }[];
  };
  const file = (brand: string, name: string) =>
    readFileSync(resolve(dir, brand, name), 'utf8').trim();

  it('has svg/** in step with brands.json', () => {
    const forms = {
      mark: 'mark-light',
      markMono: 'mark-mono',
      markSmall: 'small-light',
      ticket: 'ticket',
      ticketMono: 'ticket-mono',
    };
    for (const b of source.brands) {
      for (const [key, suffix] of Object.entries(forms)) {
        const json = b[key];
        if (typeof json !== 'string') continue;
        expect(file(b.id, `${b.id}-${suffix}.svg`), `${b.id} ${key}`).toBe(json.trim());
      }
    }
  });

  it('keeps the small one-colour form currentColor wherever one is drawn', () => {
    for (const [id, m] of Object.entries(marks))
      if (m.smallMono) expect(m.smallMono, id).toContain('currentColor');
  });

  it('emits no element with a repeated attribute', () => {
    for (const [id, m] of Object.entries(marks))
      for (const svg of [m.mark, m.mono, m.small, m.smallMono, m.ticket, m.ticketMono])
        for (const tag of svg?.match(/<[a-zA-Z][^>]*>/g) ?? []) {
          const names = [...tag.matchAll(/\s([\w:-]+)=/g)].map((x) => x[1]);
          expect(new Set(names).size, `${id} ${tag.slice(0, 60)}`).toBe(names.length);
        }
  });

  it('writes one module per brand and keeps the index to imports', () => {
    const files = brandMarksFiles(brands);
    for (const id of Object.keys(marks))
      expect(files[`brand-marks/${id}.ts`], id).toContain(`"id": "${id}"`);
    expect(files['brand-marks.ts']).not.toContain('<svg');
    expect(files['brand-marks/types.ts']).not.toContain('<svg');
  });

  it('differs between light and dark foils', () => {
    for (const [id, f] of Object.entries(brands.foils)) {
      expect(f.dark.stops, id).not.toEqual(f.light.stops);
      expect(f.dark.pillBg, id).not.toBe(f.light.pillBg);
    }
  });

  it('resolves every [data-brand] variable to a defined custom property', () => {
    const css = brandMarksCss(brands);
    const defined = new Set([...css.matchAll(/^\s*(--brand-[\w-]+):/gm)].map((m) => m[1]));
    const hooks = [...css.matchAll(/\[data-brand="([\w-]+)"\] \{([^}]*)\}/g)];
    expect(hooks.length).toBe(Object.keys(marks).length);
    for (const [, id, body = ''] of hooks) {
      const refs = [...body.matchAll(/var\((--brand-[\w-]+)\)/g)].map((m) => m[1]);
      expect(refs.length, id).toBeGreaterThanOrEqual(5);
      for (const ref of refs) expect(defined.has(ref ?? ''), `${id} ${ref}`).toBe(true);
    }
  });
});
