import { render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useSvg } from './svg-markup.tsx';

function Probe({ markup }: { markup: string }) {
  return useSvg(markup);
}
const svg = (inner: string) => `<svg xmlns="http://www.w3.org/2000/svg">${inner}</svg>`;

describe('useSvg', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('keeps the hex fallback when the browser cannot parse color-mix()', () => {
    const markup = svg(
      '<path d="M0 0" style="fill:#5320AD;fill:color-mix(in srgb,var(--f2,#7A2FFF) 68%,#000)"/>',
    );
    vi.stubGlobal('CSS', { supports: (_p: string, v: string) => !v.includes('color-mix') });
    expect(render(<Probe markup={markup} />).container.querySelector('path')?.style.fill).toBe(
      'rgb(83, 32, 173)',
    );
    vi.stubGlobal('CSS', { supports: () => true });
    const upgraded = render(<Probe markup={`${markup} `} />).container.querySelector('path');
    expect(upgraded?.getAttribute('style')).toContain('color-mix');
  });

  it('keeps coordinates on attribute names with digits', () => {
    const line = render(
      <Probe markup={svg('<line x1="2" y1="3" x2="4" y2="5"/>')} />,
    ).container.querySelector('line');
    expect(['x1', 'y1', 'x2', 'y2'].map((a) => line?.getAttribute(a))).toEqual([
      '2',
      '3',
      '4',
      '5',
    ]);
  });

  it('refuses tags outside the allowed list', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => render(<Probe markup={svg('<script>x</script>')} />)).toThrow(/not allowed/);
  });
});
