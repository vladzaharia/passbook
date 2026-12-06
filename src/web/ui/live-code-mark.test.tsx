import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LIVE_CODE_COPY } from '@/shared/copy/live-code.ts';
import {
  LIVE_CODE_GEOMETRY,
  type LiveCodeState,
  liveCodeSvgString,
} from '@/shared/live-code-mark.ts';
import { LiveCodeLockup, LiveCodeMark, LiveCodePill } from './live-code-mark.tsx';

const svgOf = (ui: React.ReactElement) =>
  render(ui).container.querySelector('svg') as SVGSVGElement;

const GEO = LIVE_CODE_GEOMETRY;

// Values from the design source, rolling-indicator/mark/final/ and notes.md.
describe('geometry matches the design', () => {
  it('has the ring, check and dash values of mark/final', () => {
    expect(GEO.ring).toBe(
      'M7.5 2.5H16.5A5 5 0 0 1 21.5 7.5V16.5A5 5 0 0 1 16.5 21.5H7.5A5 5 0 0 1 2.5 16.5V7.5A5 5 0 0 1 7.5 2.5Z',
    );
    expect(GEO.check.tick).toEqual({ d: 'M7.6 12.4L10.6 15.4L16.4 8.9', strokeWidth: 2.6 });
    expect(GEO.check.modules).toEqual({ d: 'M7.4 12.3L10.6 15.5L16.6 8.8', strokeWidth: 2.1 });
    expect(GEO.dots).toBe('M8.6 12h.01M12 12h.01M15.4 12h.01');
    expect(GEO.closedDash).toBe('13.1 86.9');
    expect(GEO.openDash).toBe('9.85 90.15');
    expect(GEO.offline).toEqual({ light: '#6B7280', dark: '#9CA3AF' });
  });

  it('draws the verified check by size', () => {
    const tick = svgOf(<LiveCodeMark state="verified" size={14} />).querySelector('.lc-check');
    expect(tick?.getAttribute('d')).toBe('M7.6 12.4L10.6 15.4L16.4 8.9');
    expect(tick?.getAttribute('stroke-width')).toBe('2.6');
    const modules = svgOf(<LiveCodeMark state="verified" size={24} />).querySelector('.lc-check');
    expect(modules?.getAttribute('d')).toBe('M7.4 12.3L10.6 15.5L16.6 8.8');
    expect(modules?.getAttribute('stroke-width')).toBe('2.1');
  });

  it('closes into 8 butt segments of 13.1', () => {
    const segs = [...svgOf(<LiveCodeMark state="closed" />).querySelectorAll('.lc-seg')];
    expect(segs).toHaveLength(8);
    for (const p of segs) {
      expect(p.getAttribute('stroke-dasharray')).toBe('13.1 86.9');
      expect(p.getAttribute('stroke-linecap')).toBe('butt');
      expect(p.getAttribute('d')).toBe(GEO.ring);
    }
  });
});

describe('LiveCodeMark', () => {
  it('switches from the Tick to the Modules at 16 px', () => {
    const tick = svgOf(<LiveCodeMark size={15} />);
    expect(tick.getAttribute('class')).toContain('lc-tick');
    expect(tick.querySelectorAll('rect')).toHaveLength(1);
    const modules = svgOf(<LiveCodeMark size={16} />);
    expect(modules.getAttribute('class')).toContain('lc-modules');
    expect(modules.querySelectorAll('rect')).toHaveLength(3);
    expect(modules.getAttribute('width')).toBe('16');
  });

  it('labels itself unless decorative', () => {
    expect(svgOf(<LiveCodeMark />).getAttribute('aria-label')).toBe(LIVE_CODE_COPY.name);
    expect(svgOf(<LiveCodeMark state="verified" />).getAttribute('aria-label')).toBe(
      'LiveCode verified',
    );
    const quiet = svgOf(<LiveCodeMark decorative />);
    expect(quiet.getAttribute('aria-hidden')).toBe('true');
    expect(quiet.getAttribute('role')).toBeNull();
  });

  it('paints foil from the brand stops, light and dark', () => {
    expect(svgOf(<LiveCodeMark />).innerHTML).toMatchSnapshot('foil light');
    expect(svgOf(<LiveCodeMark scheme="dark" />).innerHTML).toMatchSnapshot('foil dark');
  });

  it('follows currentColor in mono', () => {
    const mono = svgOf(<LiveCodeMark tone="mono" />);
    expect(mono.innerHTML).toMatchSnapshot('mono');
    expect(mono.innerHTML).not.toMatch(/#[0-9A-F]{6}/i);
  });

  it('takes a brand paint in the shape of Foil Run and defaults to Foil Run', () => {
    expect(svgOf(<LiveCodeMark tone="brand" />).innerHTML).toBe(svgOf(<LiveCodeMark />).innerHTML);
    const paint = { stops: ['#112233', '#445566', '#778899'], head: '#AABBCC' } as const;
    const svg = svgOf(<LiveCodeMark tone="brand" paint={paint} />);
    expect(svg.getAttribute('data-beat')).toBe('#112233,#445566,#778899,#AABBCC');
    expect(svg.querySelector('.lc-head')?.getAttribute('stroke')).toBe('#AABBCC');
    const segs = [...svg.querySelectorAll('.lc-seg')].map((p) => p.getAttribute('stroke'));
    expect(segs).toContain('#112233');
    expect(segs).toContain('#778899');
  });

  it('draws expired as a closed ring in --lc-caution with the clock and no centre', () => {
    expect(GEO.clock).toEqual({ tick: 'M12 8V12l3 2', modules: 'M12 8.2V12l2.8 1.8' });
    expect(GEO.caution).toEqual({ light: '#B45309', dark: '#F2B441' });
    for (const [size, d] of [
      [24, 'M12 8.2V12l2.8 1.8'],
      [14, 'M12 8V12l3 2'],
    ] as const) {
      const svg = svgOf(<LiveCodeMark state="expired" size={size} />);
      expect(svg.innerHTML).toContain('var(--lc-caution)');
      expect(svg.innerHTML).not.toMatch(/#[0-9A-F]{6}/i);
      expect(svg.getAttribute('class')).toContain('lc-closed');
      expect(svg.querySelectorAll('rect')).toHaveLength(0);
      const ring = svg.querySelectorAll('.lc-seg');
      expect(ring).toHaveLength(1);
      expect(ring[0]?.getAttribute('stroke-dasharray')).toBe('100 0');
      expect(svg.querySelector('.lc-glyph')?.getAttribute('d')).toBe(d);
    }
  });

  it('draws offline as a closed frame with the dots, in --lc-offline only', () => {
    const svg = svgOf(<LiveCodeMark state="offline" size={24} />);
    const html = svg.innerHTML;
    expect(html).toContain('var(--lc-offline)');
    expect(html).not.toMatch(/#[0-9A-F]{6}/i);
    expect(svg.getAttribute('class')).toContain('lc-closed');
    expect(svg.querySelectorAll('rect')).toHaveLength(0);
    const ring = svg.querySelectorAll('.lc-seg');
    expect(ring).toHaveLength(1);
    expect(ring[0]?.getAttribute('stroke-dasharray')).toBe('100 0');
    const dots = svg.querySelector('.lc-glyph');
    expect(dots?.getAttribute('d')).toBe(GEO.dots);
    expect(dots?.getAttribute('stroke-width')).toBe('2.1');
  });

  it('draws the verified check with --lc-ok and closes the ring', () => {
    const svg = svgOf(<LiveCodeMark state="verified" />);
    expect(svg.querySelector('path[stroke="var(--lc-ok)"]')).not.toBeNull();
    expect(svg.querySelectorAll('rect')).toHaveLength(0);
    expect(svg.querySelectorAll('.lc-seg')).toHaveLength(8);
    expect(svgOf(<LiveCodeMark state="closed" />).getAttribute('class')).toContain('lc-closed');
  });

  it('keeps the motion hooks', () => {
    const open = svgOf(<LiveCodeMark />);
    expect(open.getAttribute('data-k')).toBe('8');
    expect(open.getAttribute('data-beat')).toBe('#7A2FFF,#2F5BFF,#00A08A,#E07800');
    expect(open.querySelector('g.lc-ring')).not.toBeNull();
    expect(open.querySelector('.lc-head')).not.toBeNull();
    expect(open.querySelector('g.lc-core')).not.toBeNull();
    const segs = open.querySelectorAll('.lc-seg');
    expect(segs).toHaveLength(8);
    expect((segs[0] as SVGElement).style.getPropertyValue('--o')).toBe('0.665');
    expect([...open.querySelectorAll('.lc-m')].map((m) => m.getAttribute('class'))).toEqual([
      'lc-m lc-m0',
      'lc-m lc-m1',
      'lc-m lc-m2',
    ]);
    expect(svgOf(<LiveCodeMark size={14} />).querySelector('rect.lc-core')).not.toBeNull();
    expect(svgOf(<LiveCodeMark tone="mono" />).getAttribute('data-k')).toBe('1');
  });

  it('draws reconnecting as four round dashes with the centre dimmed', () => {
    const svg = svgOf(<LiveCodeMark state="reconnecting" />);
    expect(svg.getAttribute('class')).toContain('lc-rc');
    const segs = [...svg.querySelectorAll('.lc-seg')];
    expect(segs.map((p) => p.getAttribute('stroke-dasharray'))).toEqual([
      '12 88',
      '6 94',
      '16 84',
      '9 91',
    ]);
    expect(segs.map((p) => p.getAttribute('stroke-dashoffset'))).toEqual([
      '8.5',
      '-19.5',
      '-39.5',
      '-68',
    ]);
    expect(segs.map((p) => p.getAttribute('stroke'))).toEqual([
      '#7A2FFF',
      '#4F48FF',
      '#1B79CD',
      '#00A08A',
    ]);
    expect(svg.querySelector('g[opacity="0.35"] .lc-m')).not.toBeNull();
    expect(svg.querySelector('.lc-head')).toBeNull();
  });

  it('keeps the lockup and the pill proportions, with the word outlined', () => {
    const lockup = svgOf(<LiveCodeLockup size={48} />);
    expect(lockup.getAttribute('width')).toBe('232');
    expect(lockup.getAttribute('viewBox')).toBe('0 0 116 24');
    const pill = svgOf(<LiveCodePill tone="mono" size={24} />);
    expect(pill.getAttribute('viewBox')).toBe('0 0 88 24');
    for (const svg of [lockup, pill]) expect(svg.querySelector('text')).toBeNull();
  });
});

describe('assets/livecode', () => {
  const dir = join(process.cwd(), 'assets/livecode');
  const files = readdirSync(dir).filter((f) => f.endsWith('.svg'));
  const tones = [
    ['color', 'foil', 'light'],
    ['dark', 'foil', 'dark'],
    ['mono', 'mono', 'light'],
  ] as const;
  const expected = new Map<string, string>();
  for (const [name, tone, scheme] of tones) {
    for (const [shape, size] of [
      ['tick', 14],
      ['modules', 24],
    ] as const) {
      for (const state of [
        'open',
        'closed',
        'verified',
        'reconnecting',
        'offline',
      ] as LiveCodeState[]) {
        const file = state === 'open' ? `${shape}-${name}` : `${state}-${shape}-${name}`;
        expected.set(
          `live-code-${file}.svg`,
          liveCodeSvgString({ tone, scheme, state, size, bake: true }),
        );
      }
    }
    expected.set(
      `live-code-sealed-modules-${name}.svg`,
      liveCodeSvgString({ tone, scheme, state: 'sealed', size: 24, bake: true }),
    );
    expected.set(
      `live-code-lockup-${name}.svg`,
      liveCodeSvgString({ form: 'lockup', tone, scheme, bake: true }),
    );
  }
  for (const scheme of ['light', 'dark'] as const) {
    expected.set(
      `live-code-pill-${scheme}.svg`,
      liveCodeSvgString({ form: 'pill', scheme, bake: true }),
    );
  }

  it('ships every file with no <text>, no font and no token', () => {
    expect(files.sort()).toEqual([...expected.keys()].sort());
    expect(files).toHaveLength(38);
    for (const f of files) {
      const svg = readFileSync(join(dir, f), 'utf8');
      expect(svg, f).not.toMatch(/<text|font-family|Rubik|var\(--lc/);
    }
  });

  it('matches the generated output byte for byte', () => {
    for (const [file, svg] of expected) {
      expect(readFileSync(join(dir, file), 'utf8'), file).toBe(svg);
    }
  });

  it('bakes the check and the offline grey', () => {
    const read = (f: string) => readFileSync(join(dir, `live-code-${f}.svg`), 'utf8');
    expect(read('verified-tick-color')).toContain(
      '<path class="lc-check" d="M7.6 12.4L10.6 15.4L16.4 8.9" stroke="#060912" stroke-width="2.6"',
    );
    expect(read('verified-modules-dark')).toContain('stroke="#FFFFFF" stroke-width="2.1"');
    expect(read('offline-modules-color')).toContain('stroke="#6B7280"');
    expect(read('offline-modules-dark')).toContain('stroke="#9CA3AF"');
    expect(read('offline-modules-mono')).toContain('stroke="currentColor"');
  });
});

// The sealed mark of mark/final: a closed ring and the still squares, no check.
describe('sealed', () => {
  it('has the full ring and a hidden head of the design file (modules, mono)', () => {
    const svg = svgOf(<LiveCodeMark state="sealed" size={24} tone="mono" />);
    const seg = svg.querySelector('.lc-seg');
    expect(seg?.getAttribute('stroke-dasharray')).toBe('100 0');
    expect(seg?.getAttribute('d')).toBe(GEO.ring);
    const head = svg.querySelector('.lc-head');
    expect(head?.getAttribute('stroke-opacity')).toBe('0');
    expect(head?.getAttribute('stroke-dashoffset')).toBe('-83');
    expect(svg.getAttribute('data-k')).toBe('1');
  });

  it('is a closed ring with three still squares and no check', () => {
    const svg = svgOf(<LiveCodeMark state="sealed" size={24} />);
    expect(svg.getAttribute('class')).toContain('lc-closed');
    expect(svg.getAttribute('class')).toContain('lc-sealed');
    expect(svg.querySelector('.lc-check')).toBeNull();
    const at = [...svg.querySelectorAll('.lc-m')].map((m) => [
      m.getAttribute('x'),
      m.getAttribute('y'),
    ]);
    expect(at).toEqual([
      ['6', '6'],
      ['13', '6'],
      ['6', '13'],
    ]);
    expect(svg.getAttribute('aria-label')).toBe(LIVE_CODE_COPY.name);
  });

  it('keeps the centre square at tick size', () => {
    const svg = svgOf(<LiveCodeMark state="sealed" size={12} />);
    expect(svg.querySelector('rect.lc-core')).not.toBeNull();
    expect(svg.querySelector('.lc-check')).toBeNull();
  });
});
