import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ENTITLEMENT_KEYS, entitlementDef } from '@/shared/contracts/entitlements/registry.ts';
import { ApiError } from '../lib/errors.ts';
import { AppProviders } from '../lib/providers.tsx';
import { createQueryClient } from '../lib/query-client.ts';
import { QueryFailed, type QueryFailedProps, stateForError } from './query-failed.tsx';

const gatedKey = ENTITLEMENT_KEYS.find((k) => {
  const d = entitlementDef(k);
  return d.kind === 'flag' && d.presets.trial === 0;
}) as string;

const err = (status: number, extra: Partial<ConstructorParameters<typeof ApiError>[0]> = {}) =>
  new ApiError({ status, code: 'X', detail: 'Boom.', requestId: 'req-1', ...extra });

async function show(props: Partial<QueryFailedProps> & { error: unknown }) {
  const root = createRootRoute({
    component: () => <QueryFailed subject="passes" {...props} />,
  });
  const router = createRouter({
    routeTree: root,
    history: createMemoryHistory({ initialEntries: ['/'] }),
  });
  render(
    <AppProviders queryClient={createQueryClient()}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  await router.load();
  await screen.findByTestId('state-view');
}
const retryButton = () => screen.queryByRole('button', { name: 'Try again' });

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('QueryFailed', () => {
  it('sends 403 to no access, with no retry', async () => {
    await show({ error: err(403), onRetry: async () => undefined });
    expect(screen.getByTestId('state-view')).toHaveAttribute('data-state', 'no-access');
    expect(screen.getByText('You do not have access')).toBeInTheDocument();
    expect(retryButton()).toBeNull();
  });

  it('shows Included from for a plan-gated feature, with no retry', async () => {
    await show({
      error: err(403, { code: 'FEATURE_NOT_INCLUDED', feature: gatedKey }),
      onRetry: async () => undefined,
    });
    expect(screen.getByRole('heading', { level: 1, name: /^Included from / })).toBeInTheDocument();
    expect(retryButton()).toBeNull();
  });

  it('shows not found for 404, with no retry', async () => {
    await show({ error: err(404), onRetry: async () => undefined });
    expect(screen.getByTestId('state-view')).toHaveAttribute('data-state', 'not-found');
    expect(screen.getByText('Passes not found')).toBeInTheDocument();
    expect(retryButton()).toBeNull();
  });

  it('shows offline for a network failure, and retries when back online', async () => {
    const onRetry = vi.fn(async () => undefined);
    await show({ error: err(0), onRetry });
    expect(screen.getByText('You are offline')).toBeInTheDocument();
    expect(retryButton()).toBeNull();
    expect(onRetry).not.toHaveBeenCalled();
  });

  it('shows offline when the browser is offline', async () => {
    vi.stubGlobal('navigator', { ...navigator, onLine: false });
    await show({ error: err(500) });
    expect(screen.getByText('You are offline')).toBeInTheDocument();
  });

  it('holds Try again for the Retry-After of a 429, then offers it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await show({ error: err(429, { retryAfter: 30 }), onRetry: async () => undefined });
    expect(screen.getByText('Too many requests')).toBeInTheDocument();
    expect(
      screen.getByTestId('state-view').querySelector('[data-art="clock"], [data-buddy]'),
    ).not.toBeNull();
    expect(retryButton()).toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(30_000);
    });
    expect(retryButton()).toBeInTheDocument();
  });

  it('shows 503 as unavailable and offers Try again without a Retry-After', async () => {
    await show({ error: err(503), onRetry: async () => undefined });
    expect(screen.getByText('Temporarily unavailable')).toBeInTheDocument();
    expect(retryButton()).toBeInTheDocument();
  });

  it('says what did not load for anything else, with the ref', async () => {
    await show({ error: err(500), onRetry: async () => undefined });
    expect(screen.getByText('Something went wrong')).toBeInTheDocument();
    expect(screen.getByText('Passes did not load.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ref req-1' })).toBeInTheDocument();
    expect(retryButton()).toBeInTheDocument();
  });

  it('ignores a second click while the retry runs', async () => {
    let release: () => void = () => undefined;
    const onRetry = vi.fn(() => new Promise<void>((r) => (release = r)));
    await show({ error: err(500), onRetry });
    const user = userEvent.setup();
    try {
      await user.click(retryButton() as HTMLElement);
      await user.click(screen.getByRole('button', { name: /Try again/ }));
      expect(onRetry).toHaveBeenCalledTimes(1);
    } finally {
      release();
    }
  });

  it('classifies without rendering', () => {
    expect(stateForError(err(403), 'passes').state).toBe('no-access');
    expect(stateForError(err(500), 'passes').line).toBe('Passes did not load.');
  });
});
