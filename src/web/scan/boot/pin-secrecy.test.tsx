import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OverridePinTray } from '../result/override-trays.tsx';
import type { BadgeOverride } from '../result/use-badge-override.ts';
import { PinTray } from './badge-trays.tsx';
import { StepUpTray } from './step-up-tray.tsx';
import type { BadgeStepUp } from './use-badge-step-up.ts';

const PIN = '482915';

describe('PinTray secrecy', () => {
  afterEach(() => vi.restoreAllMocks());

  it('the PIN reaches only onPin, never console or storage', () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => undefined),
    );
    const store = vi.spyOn(Storage.prototype, 'setItem');
    const onPin = vi.fn();
    render(
      <PinTray
        step="pin"
        until={Date.now() + 60_000}
        shake={0}
        line={null}
        onPin={onPin}
        onClose={vi.fn()}
      />,
    );
    for (const d of PIN) fireEvent.click(screen.getByRole('button', { name: d }));
    expect(onPin).toHaveBeenCalledExactlyOnceWith(PIN);
    for (const s of spies) expect(JSON.stringify(s.mock.calls)).not.toContain(PIN);
    expect(JSON.stringify(store.mock.calls)).not.toContain(PIN);
  });

  function watch() {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => undefined),
    );
    return { spies, store: vi.spyOn(Storage.prototype, 'setItem') };
  }
  const type = () => {
    for (const d of PIN) fireEvent.click(screen.getByRole('button', { name: d }));
  };

  it('the override tray sends the PIN only to submitPin', () => {
    const { spies, store } = watch();
    const submitPin = vi.fn();
    const o = {
      view: 'pin',
      step: 'pin',
      summary: null,
      until: Date.now() + 120_000,
      ms: 120_000,
      line: null,
      shake: 0,
      armed: true,
      approvedAt: null,
      open: vi.fn(),
      close: vi.fn(),
      submitPin,
      done: vi.fn(),
    } as BadgeOverride;
    render(<OverridePinTray o={o} />);
    type();
    expect(submitPin).toHaveBeenCalledExactlyOnceWith(PIN);
    for (const s of spies) expect(JSON.stringify(s.mock.calls)).not.toContain(PIN);
    expect(JSON.stringify(store.mock.calls)).not.toContain(PIN);
  });

  it('the step-up tray sends the PIN only to submitPin', () => {
    const { spies, store } = watch();
    const submitPin = vi.fn();
    const s = {
      view: 'pin',
      checking: false,
      line: null,
      shake: 0,
      armed: true,
      open: vi.fn(),
      close: vi.fn(),
      submitPin,
    } as BadgeStepUp;
    render(<StepUpTray s={s} needs="high" />);
    type();
    expect(submitPin).toHaveBeenCalledExactlyOnceWith(PIN);
    for (const sp of spies) expect(JSON.stringify(sp.mock.calls)).not.toContain(PIN);
    expect(JSON.stringify(store.mock.calls)).not.toContain(PIN);
  });
});
