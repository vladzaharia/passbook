import { render } from '@testing-library/react';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LIVE_CODE_COPY } from '@/shared/copy/live-code.ts';
import { liveCodeSvgString } from '@/shared/live-code-mark.ts';
import { LiveCodeLockup, LiveCodeMark, LiveCodePill } from './live-code-mark.tsx';

const svgOf = (ui: React.ReactElement) =>
  render(ui).container.querySelector('svg') as SVGSVGElement;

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

  it('follows currentColor in mono and the brand paint in brand', () => {
    const mono = svgOf(<LiveCodeMark tone="mono" />);
    expect(mono.innerHTML).toMatchSnapshot('mono');
    expect(mono.innerHTML).not.toMatch(/#[0-9A-F]{6}/i);
    expect(svgOf(<LiveCodeMark tone="brand" />).innerHTML).toContain('var(--lc-brand');
  });

  it('draws offline with --lc-offline only', () => {
    const html = svgOf(<LiveCodeMark state="offline" />).innerHTML;
    expect(html).toContain('var(--lc-offline)');
    expect(html).not.toMatch(/#[0-9A-F]{6}/i);
  });

  it('draws the verified check with --lc-ok and closes the ring', () => {
    const svg = svgOf(<LiveCodeMark state="verified" />);
    expect(svg.querySelector('path[stroke="var(--lc-ok)"]')).not.toBeNull();
    expect(svg.querySelectorAll('rect')).toHaveLength(0);
    expect(svgOf(<LiveCodeMark state="closed" />).getAttribute('class')).toContain('lc-closed');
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
  it('ships all 23 files with no <text> and no font', () => {
    expect(files).toHaveLength(23);
    for (const f of files) {
      const svg = readFileSync(join(dir, f), 'utf8');
      expect(svg, f).not.toMatch(/<text|font-family|Rubik/);
    }
  });
  it('matches what the kit draws', () => {
    expect(readFileSync(join(dir, 'live-code-modules-mono.svg'), 'utf8')).toBe(
      liveCodeSvgString({ tone: 'mono', size: 24 }),
    );
    expect(readFileSync(join(dir, 'live-code-lockup-dark.svg'), 'utf8')).toBe(
      liveCodeSvgString({ form: 'lockup', scheme: 'dark' }),
    );
  });
});
