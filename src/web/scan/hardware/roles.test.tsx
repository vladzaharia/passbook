import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sessionFixture } from '../boot/session.test-support.ts';
import { CustomerDisplayPage } from '../customer-display.tsx';
import { LiveScreen } from '../live/live-screen.tsx';

class Socket {
  static readonly OPEN = 1;
  readyState = 1;
  onmessage = null;
  onclose = null;
  send() {}
  close() {}
}

beforeEach(() => {
  vi.stubGlobal('WebSocket', Socket);
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  }));
});
afterEach(() => vi.unstubAllGlobals());

const withRole = (deviceRole: 'monitor' | 'customer') => {
  const base = sessionFixture();
  return { ...base, scanner: base.scanner ? { ...base.scanner, deviceRole } : null };
};

describe('where the hardware opener shows', () => {
  it('shows on the monitor', () => {
    render(<LiveScreen session={withRole('monitor')} refetch={async () => undefined} />);
    expect(screen.getByTestId('hardware-open')).toBeInTheDocument();
  });

  it('never shows to customers', () => {
    const { unmount } = render(
      <LiveScreen session={withRole('customer')} refetch={async () => undefined} />,
    );
    expect(screen.queryByTestId('hardware-open')).toBeNull();
    unmount();
    render(<CustomerDisplayPage />);
    expect(screen.queryByTestId('hardware-open')).toBeNull();
  });
});
