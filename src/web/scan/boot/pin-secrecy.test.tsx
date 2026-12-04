import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PinTray } from './badge-trays.tsx';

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
});
