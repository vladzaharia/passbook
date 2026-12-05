import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sessionFixture } from '../boot/session.test-support.ts';
import { LiveScreen } from './live-screen.tsx';

class IdleSocket {
  static readonly OPEN = 1;
  readyState = IdleSocket.OPEN;
  onmessage = null;
  onopen = null;
  onclose = null;
  send() {}
  close() {}
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket', IdleSocket);
  vi.stubGlobal(
    'matchMedia',
    (query: string) => ({ matches: false, media: query }) as MediaQueryList,
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('screen heartbeat', () => {
  it('beats on the first tick and then every 30 s', () => {
    const heartbeat = vi.fn(async () => undefined);
    render(
      <LiveScreen
        session={sessionFixture()}
        refetch={async () => undefined}
        heartbeat={heartbeat}
      />,
    );
    act(() => void vi.advanceTimersByTime(5_000));
    expect(heartbeat).toHaveBeenCalledTimes(1);
    act(() => void vi.advanceTimersByTime(25_000));
    expect(heartbeat).toHaveBeenCalledTimes(1);
    act(() => void vi.advanceTimersByTime(5_000));
    expect(heartbeat).toHaveBeenCalledTimes(2);
  });

  it('survives a failed beat', () => {
    const heartbeat = vi.fn(async () => {
      throw new Error('offline');
    });
    render(
      <LiveScreen
        session={sessionFixture()}
        refetch={async () => undefined}
        heartbeat={heartbeat}
      />,
    );
    act(() => void vi.advanceTimersByTime(35_000));
    expect(heartbeat).toHaveBeenCalledTimes(2);
  });
});
