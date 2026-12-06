import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  assertFoilColours,
  brandMarksCss,
  brandMarksFiles,
  composeBrandMarks,
} from './build-brand-marks.ts';

const root = resolve(import.meta.dirname, '..');
const brands = composeBrandMarks(root);
const { marks } = brands;

describe('brand marks', () => {
  it('has the twelve brands and TrueTag pair as its own entry', () => {
    expect(Object.keys(marks).sort()).toEqual(
      [
        'askbuddy',
        'autoup',
        'badgein',
        'greenlight',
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

describe('greenlight, pill, tokens', () => {
  const modeIds = ['greenlight-badge', 'greenlight-pin', 'greenlight-remote'];

  it('has Greenlight and one mark, mono pair per mode, each its own module', () => {
    expect(Object.keys(brands.modes).sort()).toEqual(modeIds);
    const files = brandMarksFiles(brands);
    for (const id of modeIds) {
      const m = brands.modes[id];
      expect(m?.mark, id).toContain('viewBox="0 0 24 24"');
      expect(m?.mono, id).toContain('currentColor');
      expect(files[`brand-marks/${id}.ts`], id).toContain(`"id": "${id}"`);
      expect(files['brand-marks.ts']).not.toContain(id);
    }
    for (const form of ['mark', 'mono', 'small', 'ticket', 'ticketMono'] as const)
      expect(marks.greenlight?.[form], form).toBeTruthy();
    expect(marks.greenlight?.mono).toContain('currentColor');
  });

  it('flags no brand as a placeholder and keeps the pass-code name', () => {
    for (const [id, m] of Object.entries(marks)) expect(m.placeholder, id).toBe(false);
    expect(marks.quadcode?.name).toBe('QuadCode');
  });

  it('uses the one pill background for every brand', () => {
    for (const f of Object.values(brands.foils)) {
      expect(f.light.pillBg).toBe('#ECEEFB');
      expect(f.dark.pillBg).toBe('#1A1F38');
    }
  });

  it('emits the PassBook master foil and the pass-code digit default', () => {
    const css = brandMarksCss(brands);
    expect(css).toContain('--brand-passbook-f2: #7A2FFF;');
    expect(css).toContain('--brand-quadcode-digit: #0076C3;');
    expect(css).toContain('--brand-quadcode-digit: #85C4FF;');
  });
});

describe('brand marks against the designer files', () => {
  const dir = resolve(root, 'assets/brands/svg');
  const source = JSON.parse(readFileSync(resolve(root, 'assets/brands/brands.json'), 'utf8')) as {
    brands: { id: string; [k: string]: unknown }[];
  };
  const file = (brand: string, name: string) =>
    readFileSync(resolve(dir, brand, name), 'utf8').trim();

  const forms = {
    mark: 'mark-light',
    markMono: 'mark-mono',
    markSmall: 'small-light',
    ticket: 'ticket',
    ticketMono: 'ticket-mono',
  };
  const inner = (svg: string) => svg.slice(svg.indexOf('>') + 1);
  const fallbacks = (svg: string) => svg.replace(/#[0-9A-Fa-f]{3,8}\b/g, '#');
  const entries = source.brands.flatMap((b) => [
    { dir: b.id, id: b.id, json: b },
    ...(b.pair ? [{ dir: b.id, id: (b.pair as { id: string }).id, json: b.pair as typeof b }] : []),
  ]);

  it('has svg/** in step with brands.json, for the pair too', () => {
    for (const { dir, id, json } of entries)
      for (const [key, suffix] of Object.entries(forms)) {
        const text = json[key];
        if (typeof text !== 'string') continue;
        expect(file(dir, `${id}-${suffix}.svg`), `${id} ${key}`).toBe(text.trim());
      }
  });

  it('has the mode icons in step with the designer files', () => {
    const gl = source.brands.find((b) => b.id === 'greenlight') as unknown as {
      modes: Record<string, { mark: string; mono: string }>;
    };
    for (const [mode, m] of Object.entries(gl.modes)) {
      expect(file('greenlight', `greenlight-mode-${mode}.svg`)).toBe(m.mark.trim());
      expect(file('greenlight', `greenlight-mode-${mode}-mono.svg`)).toBe(m.mono.trim());
    }
  });

  it('has the small mono form on disk as the generated one', () => {
    for (const { dir, id } of entries)
      expect(inner(file(dir, `${id}-small-mono.svg`)), id).toBe(inner(marks[id]?.smallMono ?? ''));
  });

  it('has dark forms that differ from the light ones only in colour values', () => {
    for (const { dir, id } of entries)
      for (const form of ['mark', 'small', 'pill', 'lockup']) {
        // Greenlight's pills are per mode: pill-greenlight, pill-badge, ...
        const name = id === 'greenlight' && form === 'pill' ? 'pill-greenlight' : form;
        const light = file(dir, `${id}-${name}-light.svg`);
        const dark = file(dir, `${id}-${name}-dark.svg`);
        expect(fallbacks(dark), `${id} ${form}`).toBe(fallbacks(light));
      }
  });

  it('has a small one-colour form, drawn in currentColor, for every entry', () => {
    for (const [id, m] of Object.entries(marks)) {
      expect(m.smallMono, id).toBeTruthy();
      expect(m.smallMono, id).toContain('currentColor');
    }
  });

  it('emits the Ask Buddy paint per theme and scopes it on the mark host', () => {
    const css = brandMarksCss(brands);
    const light = css.split('[data-theme="dark"]')[0] ?? '';
    const dark = css.split('[data-theme="dark"] {')[1]?.split('}')[0] ?? '';
    for (const k of ['l', 'o', 'a', 'ink']) {
      expect(light).toContain(`--brand-askbuddy-${k}:`);
      expect(dark).toContain(`--brand-askbuddy-${k}:`);
    }
    expect(light).toContain('--brand-askbuddy-o: #FFFFFF');
    expect(dark).toContain('--brand-askbuddy-o: #0D111B');
    const hook = css.match(/\[data-brand="askbuddy"\] \{([^}]*)\}/)?.[1] ?? '';
    for (const k of ['l', 'o', 'a']) expect(hook).toContain(`--${k}: var(--brand-askbuddy-${k});`);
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

describe('foil colours', () => {
  it('refuses a value that is not a hex colour', () => {
    const good = brands.foils.livecode;
    if (!good) throw new Error('no livecode foil');
    expect(() => assertFoilColours('livecode', good)).not.toThrow();
    const bad = { ...good, light: { ...good.light, pillBg: 'red;}a{' } };
    expect(() => assertFoilColours('livecode', bad)).toThrow(/hex colour/);
    expect(() => assertFoilColours('livecode', { ...good, tagFace: 'url(x)' })).toThrow(/hex/);
  });
});
