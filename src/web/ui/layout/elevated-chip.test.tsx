import { QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionResponse } from '@/shared/contracts/session.ts';
import { createQueryClient } from '../../lib/query-client.ts';
import { sessionQuery } from '../../lib/session.ts';
import { ELEVATION_WINDOW_MS } from '../../lib/step-up.ts';
import { ElevatedChip } from './elevated-chip.tsx';

const AUTH = 1_000_000;
function mount(now?: number) {
  const client = createQueryClient();
  client.setQueryData<SessionResponse>(sessionQuery.queryKey, {
    authenticated: true,
    user: { id: 'u', name: null, primaryEmail: 'a@b.example' },
    roles: ['admin'],
    csrfToken: 'c',
    amr: 'oidc',
    authTime: AUTH,
    expiresAt: AUTH + 1e9,
  } as unknown as SessionResponse);
  return render(
    <QueryClientProvider client={client}>
      <ElevatedChip now={now} />
    </QueryClientProvider>,
  );
}

afterEach(() => vi.useRealTimers());

describe('elevated chip', () => {
  it('counts down from the sign-in, gold in the last minute', () => {
    const { container } = mount(AUTH + 60_000);
    expect(screen.getByRole('timer')).toHaveTextContent('8:00');
    expect(container.querySelector('[data-last]')).toBeNull();
  });

  it('turns gold under a minute and is gone at zero', () => {
    const { container, unmount } = mount(AUTH + ELEVATION_WINDOW_MS - 30_000);
    expect(screen.getByRole('timer')).toHaveTextContent('0:30');
    expect(container.querySelector('[data-last]')).not.toBeNull();
    unmount();
    const gone = mount(AUTH + ELEVATION_WINDOW_MS);
    expect(gone.container.querySelector('[data-elevated]')).toBeNull();
  });

  it('ticks each second and removes itself, with its interval, at expiry', () => {
    vi.useFakeTimers();
    vi.setSystemTime(AUTH + ELEVATION_WINDOW_MS - 3000);
    const { container } = mount();
    const cleared = vi.spyOn(globalThis, 'clearInterval');
    expect(screen.getByRole('timer')).toHaveTextContent('0:03');
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.getByRole('timer')).toHaveTextContent('0:02');
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(container.querySelector('[data-elevated]')).toBeNull();
    expect(cleared).toHaveBeenCalled();
  });
});
