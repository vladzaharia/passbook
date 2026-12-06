import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { SessionResponse } from '@/shared/contracts/session.ts';
import { STEP_UP_SECONDS } from '@/shared/sign-in.ts';
import { createQueryClient } from '../../lib/query-client.ts';
import { sessionQuery } from '../../lib/session.ts';
import { ElevatedChip } from './elevated-chip.tsx';

const AUTH = 1_000_000;
function mount(now: number) {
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

describe('elevated chip', () => {
  it('counts down from the sign-in, gold in the last minute', () => {
    const { container } = mount(AUTH + 60_000);
    expect(screen.getByRole('timer')).toHaveTextContent('9:00');
    expect(container.querySelector('[data-last]')).toBeNull();
  });

  it('turns gold under a minute and is gone at zero', () => {
    const { container, unmount } = mount(AUTH + (STEP_UP_SECONDS - 30) * 1000);
    expect(screen.getByRole('timer')).toHaveTextContent('0:30');
    expect(container.querySelector('[data-last]')).not.toBeNull();
    unmount();
    const gone = mount(AUTH + STEP_UP_SECONDS * 1000);
    expect(gone.container.querySelector('[data-elevated]')).toBeNull();
  });
});
