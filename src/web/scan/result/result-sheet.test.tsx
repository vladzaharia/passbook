import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ResultSheet } from './result-sheet.tsx';
import { SHEET_DRAG_PX, SHEET_FLICK, settleSheet } from './use-sheet-detent.ts';

describe('settleSheet', () => {
  it('retracts on a long or fast pull down from compact, only when dismissible', () => {
    expect(settleSheet('compact', SHEET_DRAG_PX + 1, 400, true)).toBe('retract');
    expect(settleSheet('compact', 30, 30, true)).toBe('retract');
    expect(settleSheet('compact', SHEET_DRAG_PX + 1, 400, false)).toBe('compact');
  });
  it('returns to compact from expanded instead of retracting', () => {
    expect(settleSheet('expanded', 120, 400, true)).toBe('compact');
  });
  it('expands on a pull up', () => {
    expect(settleSheet('compact', -(SHEET_DRAG_PX + 1), 400, true)).toBe('expanded');
    expect(settleSheet('compact', -30, 30 / (SHEET_FLICK + 0.1), true)).toBe('expanded');
  });
  it('ignores a few pixels at speed', () => {
    expect(settleSheet('compact', 7, 5, true)).toBe('compact');
    expect(settleSheet('compact', -7, 5, true)).toBe('compact');
  });
  it('stays on a short slow drag', () => {
    expect(settleSheet('compact', 10, 400, true)).toBe('compact');
    expect(settleSheet('expanded', -10, 400, true)).toBe('expanded');
  });
});

describe('ResultSheet', () => {
  const grab = () => screen.getByRole('button', { name: 'Result details' });

  it('shows its card at once, compact, with the grabber', () => {
    render(
      <ResultSheet>
        <div className="scan-result">Checked in</div>
      </ResultSheet>,
    );
    expect(screen.getByText('Checked in')).toBeVisible();
    expect(screen.getByTestId('scan-sheet')).toHaveAttribute('data-detent', 'compact');
    expect(grab()).toHaveAttribute('aria-expanded', 'false');
  });

  it('toggles between compact and expanded from the grabber', () => {
    render(
      <ResultSheet>
        <div className="scan-result">Card</div>
      </ResultSheet>,
    );
    fireEvent.pointerDown(grab(), { clientY: 500, pointerId: 1 });
    fireEvent.pointerUp(grab(), { clientY: 500, pointerId: 1 });
    expect(screen.getByTestId('scan-sheet')).toHaveAttribute('data-detent', 'expanded');
    expect(grab()).toHaveAttribute('aria-expanded', 'true');
    fireEvent.keyDown(grab(), { key: 'ArrowDown' });
    expect(screen.getByTestId('scan-sheet')).toHaveAttribute('data-detent', 'compact');
  });

  it('toggles with Enter and Space, and resets to compact on a new scan', () => {
    const { rerender } = render(
      <ResultSheet resetKey="a">
        <div className="scan-result">Card</div>
      </ResultSheet>,
    );
    const sheet = screen.getByTestId('scan-sheet');
    fireEvent.keyDown(grab(), { key: 'Enter' });
    expect(sheet).toHaveAttribute('data-detent', 'expanded');
    expect(grab()).toHaveAttribute('aria-expanded', 'true');
    fireEvent.keyDown(grab(), { key: ' ' });
    expect(sheet).toHaveAttribute('data-detent', 'compact');
    fireEvent.keyDown(grab(), { key: 'Enter' });
    rerender(
      <ResultSheet resetKey="a">
        <div className="scan-result">Card</div>
      </ResultSheet>,
    );
    expect(sheet).toHaveAttribute('data-detent', 'expanded');
    rerender(
      <ResultSheet resetKey="b">
        <div className="scan-result">Next</div>
      </ResultSheet>,
    );
    expect(sheet).toHaveAttribute('data-detent', 'compact');
  });

  it('swipes down to retract', () => {
    const onRetract = vi.fn();
    render(
      <ResultSheet onRetract={onRetract}>
        <div className="scan-result">Card</div>
      </ResultSheet>,
    );
    fireEvent.pointerDown(grab(), { clientY: 500, pointerId: 1 });
    fireEvent.pointerMove(grab(), { clientY: 640, pointerId: 1 });
    expect(screen.getByTestId('scan-sheet').style.getPropertyValue('--sheet-drag')).toBe('140px');
    fireEvent.pointerUp(grab(), { clientY: 640, pointerId: 1 });
    expect(onRetract).toHaveBeenCalledTimes(1);
  });

  it('starts unsettled, and the swap fade is keyed on settled in the CSS', () => {
    render(
      <ResultSheet>
        <div className="scan-result">Card</div>
      </ResultSheet>,
    );
    // jsdom has no animation events, so only the hook and the rule that reads it are checked here.
    expect(screen.getByTestId('scan-sheet')).not.toHaveAttribute('data-settled');
    const css = readFileSync(join(process.cwd(), 'src/web/scan/result/motion.css'), 'utf8');
    expect(css).toMatch(/\[data-settled\][^{]*\{[^}]*scan-sheet-swap/);
  });

  it('keeps the card in place when a different card replaces it', () => {
    const { rerender } = render(
      <ResultSheet>
        <div className="scan-result">First</div>
      </ResultSheet>,
    );
    rerender(
      <ResultSheet>
        <div className="scan-result">Second</div>
      </ResultSheet>,
    );
    expect(screen.getAllByTestId('scan-sheet')).toHaveLength(1);
    expect(screen.getByText('Second')).toBeVisible();
  });
});
