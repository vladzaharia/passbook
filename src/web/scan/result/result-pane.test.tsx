import { readFileSync } from 'node:fs';
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CONSOLE_MIN_WIDTH } from '../../../shared/scan-surfaces.ts';
import { ScanShell } from '../ui/scan-shell.tsx';
import {
  CAMERA_MIN_WIDTH,
  PANE_WIDE_FROM,
  PANE_WIDTH,
  PANE_WIDTH_WIDE,
  paneWidthFor,
  SHORT_MAX_HEIGHT,
} from './pane.ts';
import { ThermalCard } from './thermal-card.tsx';

const read = (p: string) => readFileSync(`${process.cwd()}/src/web/scan/${p}`, 'utf8');

function wideWindow(matches: boolean) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockReturnValue({
      matches,
      addEventListener: () => {},
      removeEventListener: () => {},
    }),
  );
}
afterEach(() => vi.unstubAllGlobals());

describe('pane widths', () => {
  it('keeps 320 for the camera until the 400 pane fits and grows to 440 from 1180', () => {
    expect(CONSOLE_MIN_WIDTH).toBe(640);
    expect(paneWidthFor(CONSOLE_MIN_WIDTH - 1)).toBeNull();
    expect(paneWidthFor(CONSOLE_MIN_WIDTH)).toBe(320);
    expect(paneWidthFor(667)).toBe(347);
    expect(paneWidthFor(720)).toBe(PANE_WIDTH);
    expect(paneWidthFor(PANE_WIDE_FROM - 1)).toBe(400);
    expect(paneWidthFor(PANE_WIDE_FROM)).toBe(PANE_WIDTH_WIDE);
    expect(PANE_WIDTH_WIDE).toBe(440);
  });
  it('carries the same widths and breakpoints in CSS', () => {
    const css = read('result/result-pane.css');
    expect(css).toContain(`--pane-w: min(${PANE_WIDTH}px, 100% - ${CAMERA_MIN_WIDTH}px)`);
    expect(css).toContain(`--pane-w: ${PANE_WIDTH_WIDE}px`);
    expect(css).toContain(`min-width: ${PANE_WIDE_FROM}px`);
    const short = read('ui/scan-short.css');
    expect(short).toContain(
      `min-width: ${CONSOLE_MIN_WIDTH}px) and (max-height: ${SHORT_MAX_HEIGHT}px`,
    );
  });
});

describe('ScanShell by width', () => {
  it('keeps the camera panel the same size before and after a verdict', () => {
    wideWindow(true);
    const { container, rerender } = render(<ScanShell surface="phone" />);
    const main = () => container.querySelector('main') as HTMLElement;
    expect(screen.getByTestId('scan-pane')).toBeInTheDocument();
    const before = [main().hasAttribute('data-wide'), screen.getByTestId('scan-camera').className];
    rerender(<ScanShell surface="phone" tint="green" card={<div className="scan-result" />} />);
    const after = [main().hasAttribute('data-wide'), screen.getByTestId('scan-camera').className];
    expect(after).toEqual(before);
    expect(screen.getByTestId('scan-pane')).toBeInTheDocument();
    // The camera panel's width is the pane's reserve alone, set by data-wide and never by the card.
    expect(read('result/result-pane.css')).toMatch(
      /\[data-wide\] > \.scan-tint,\s*\.scan-shell\[data-wide\] > \.scan-cam \{\s*inset-inline-end: var\(--pane-w\)/,
    );
  });
  it('orders the short stylesheet after the tokens it overrides', () => {
    const src = read('ui/scan-shell.tsx');
    expect(src.indexOf('./scan-short.css')).toBeGreaterThan(src.indexOf('./scan-tokens.css'));
  });
  it('shows a side pane from the console floor and no sheet', () => {
    wideWindow(true);
    const { container } = render(
      <ScanShell surface="phone" tint="green" card={<div className="scan-result" />} />,
    );
    expect(screen.getByTestId('scan-pane')).toBeInTheDocument();
    expect(container.querySelector('.scan-sheet')).toBeNull();
    expect(container.querySelector('main')).toHaveAttribute('data-wide');
  });
  it('keeps the bottom sheet below the floor', () => {
    wideWindow(false);
    const { container } = render(
      <ScanShell surface="phone" tint="green" card={<div className="scan-result" />} />,
    );
    expect(container.querySelector('.scan-sheet')).not.toBeNull();
    expect(container.querySelector('[data-testid="scan-pane"]')).toBeNull();
  });
  it.each(['operator', 'duo'] as const)(
    'has no pane and no frame on %s at any width',
    (surface) => {
      wideWindow(true);
      const { container } = render(
        <ScanShell surface={surface} tint="green" card={<div className="scan-result" />} />,
      );
      expect(container.querySelector('[data-testid="scan-pane"]')).toBeNull();
      expect(container.querySelector('main')).not.toHaveAttribute('data-wide');
      expect(container.querySelector('.scan-frame')).toBeNull();
    },
  );
  it('shows the thermal card in the pane', () => {
    wideWindow(true);
    render(<ScanShell surface="phone" thermal={{ level: 'slow' }} />);
    expect(screen.getByTestId('scan-thermal')).toHaveAttribute('data-level', 'slow');
  });
});

describe('thermal card visibility', () => {
  it('shows no card without a heat state, and one per state with it', () => {
    wideWindow(true);
    const { rerender } = render(<ScanShell surface="phone" />);
    expect(screen.queryByTestId('scan-thermal')).toBeNull();
    for (const level of ['slow', 'off'] as const) {
      rerender(<ScanShell surface="phone" thermal={{ level }} />);
      expect(screen.getByTestId('scan-thermal')).toHaveAttribute('data-level', level);
    }
  });
});

describe('ThermalCard camera on', () => {
  it('offers Camera on once the camera is held off, even after the phone cools', () => {
    const on = vi.fn();
    render(<ThermalCard level="cooled" onCameraOn={on} />);
    screen.getByRole('button', { name: /camera on/i }).click();
    expect(on).toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /camera off/i })).toBeNull();
  });
});

describe('ThermalCard', () => {
  it('offers Camera off only while slowed; typing stays live', () => {
    const { rerender } = render(<ThermalCard level="slow" />);
    expect(screen.getByRole('button', { name: 'Camera off' })).toBeInTheDocument();
    rerender(<ThermalCard level="off" />);
    expect(screen.queryByRole('button', { name: 'Camera off' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Type a code' })).toBeInTheDocument();
  });
  it('uses tokens only', () => {
    const css = read('result/thermal-card.css');
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(css).not.toMatch(/\d+ms/);
  });
});
