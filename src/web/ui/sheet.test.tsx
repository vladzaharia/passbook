import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Sheet, SheetContent } from './sheet.tsx';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['performance', 'Date'] });
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, value: 300 });
  HTMLElement.prototype.setPointerCapture = vi.fn();
});
afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(HTMLElement.prototype, 'offsetWidth');
});

function open(onOpenChange = vi.fn()) {
  render(
    <Sheet open onOpenChange={onOpenChange}>
      <SheetContent title="Menu" side="right">
        <p>Body</p>
      </SheetContent>
    </Sheet>,
  );
  return { onOpenChange, sheet: screen.getByRole('dialog') };
}

const drag = (sheet: HTMLElement, dx: number, ms: number, pointerType = 'touch') => {
  fireEvent.pointerDown(sheet, {
    pointerType,
    pointerId: 1,
    clientX: 100,
    clientY: 50,
    timeStamp: 0,
  });
  fireEvent.pointerMove(sheet, { pointerType, pointerId: 1, clientX: 100 + dx, clientY: 50 });
  vi.advanceTimersByTime(ms);
  fireEvent.pointerUp(sheet, {
    pointerType,
    pointerId: 1,
    clientX: 100 + dx,
    clientY: 50,
    timeStamp: ms,
  });
};

describe('Sheet drag to close', () => {
  it('closes after a drag past 40% of the width', () => {
    const { onOpenChange, sheet } = open();
    drag(sheet, 200, 2000);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('springs back after a short, slow drag', () => {
    const { onOpenChange, sheet } = open();
    drag(sheet, 40, 2000);
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(sheet.style.transform).toBe('');
  });

  it('does not close a guarded sheet on a swipe; it springs back and calls onBlocked', () => {
    const onOpenChange = vi.fn();
    const onBlocked = vi.fn();
    render(
      <Sheet open onOpenChange={onOpenChange}>
        <SheetContent title="Key" side="right" guard onBlocked={onBlocked}>
          <p>Body</p>
        </SheetContent>
      </Sheet>,
    );
    const sheet = screen.getByRole('dialog');
    drag(sheet, 250, 100);
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(onBlocked).toHaveBeenCalledTimes(1);
    expect(sheet.style.transform).toBe('');
  });

  it('ignores a mouse drag', () => {
    const { onOpenChange, sheet } = open();
    drag(sheet, 250, 100, 'mouse');
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});

describe('sheet scroll body', () => {
  it('takes keyboard focus only while it overflows', () => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    );
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
      configurable: true,
      value: 500,
    });
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
      configurable: true,
      value: 200,
    });
    try {
      open();
      expect(screen.getByText('Body').parentElement).toHaveAttribute('tabindex', '0');
    } finally {
      Reflect.deleteProperty(HTMLElement.prototype, 'scrollHeight');
      Reflect.deleteProperty(HTMLElement.prototype, 'clientHeight');
      vi.unstubAllGlobals();
    }
  });

  it('stays out of the tab order when it fits', () => {
    open();
    expect(screen.getByText('Body').parentElement).not.toHaveAttribute('tabindex');
  });
});

describe('Sheet sizes and header', () => {
  const sheetOf = (props: Record<string, unknown>) => {
    render(
      <Sheet open>
        <SheetContent title="Key" {...props}>
          <p>Body</p>
        </SheetContent>
      </Sheet>,
    );
    return screen.getByRole('dialog');
  };

  it('sizes a side panel', () => {
    expect(sheetOf({ side: 'right', size: 'lg' }).className).toContain('sm:w-[45rem]');
  });

  it('sizes a bottom sheet and shows its handle', () => {
    const sheet = sheetOf({ side: 'bottom', size: 'lg' });
    expect(sheet.className).toContain('h-[88dvh]');
    expect(sheet.querySelector('[data-sheet-handle]')).not.toBeNull();
  });

  it('keeps the title as the name over a custom header', () => {
    sheetOf({ header: <b>Logo</b> });
    expect(screen.getByText('Logo')).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Key' })).toBeInTheDocument();
  });

  it('guard blocks Escape, hides Close and reports the attempt', () => {
    const onBlocked = vi.fn();
    const onOpenChange = vi.fn();
    render(
      <Sheet open onOpenChange={onOpenChange}>
        <SheetContent title="Key" guard onBlocked={onBlocked}>
          <p>Body</p>
        </SheetContent>
      </Sheet>,
    );
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onBlocked).toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
  });
});
