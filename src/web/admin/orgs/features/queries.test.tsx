import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { ENTITLEMENT_KEYS, presetValues } from '@/shared/contracts/entitlements.ts';
import { json, stubFetch } from '@/web/lib/test-utils.tsx';
import { useSetFeatures } from './queries.ts';

const saved = {
  orgId: 'o1',
  preset: 'trial',
  presetLabel: 'Stub',
  revision: 4,
  updatedAt: 1,
  items: ENTITLEMENT_KEYS.map((key) => ({
    key,
    value: presetValues('trial')[key],
    presetValue: presetValues('trial')[key],
    source: 'preset',
    note: null,
    expiresAt: null,
  })),
  presets: [],
};

describe('useSetFeatures', () => {
  it('invalidates the platform and customer reads of the org after a save', async () => {
    stubFetch({ '/api/v1/platform/orgs/o1/entitlements': () => json(saved) });
    const client = new QueryClient();
    const keys = [
      ['platform', 'orgs', 'o1', 'plan'],
      ['orgs', 'plan', 'o1'],
      ['orgs', 'usage', 'o1'],
      ['orgs', 'usage', 'o1', 'daily', 'live_passes'],
      ['orgs', 'entitlements', 'o1'],
      ['orgs', 'detail', 'o1'],
    ];
    for (const key of keys) client.setQueryData(key, {});
    client.setQueryData(['orgs', 'plan', 'o2'], {});
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useSetFeatures('o1', 3), { wrapper });
    await act(() => result.current.mutateAsync({ preset: 'trial', overrides: {} }));
    await waitFor(() => {
      for (const key of keys) expect(client.getQueryState(key)?.isInvalidated).toBe(true);
    });
    expect(client.getQueryState(['orgs', 'plan', 'o2'])?.isInvalidated).toBe(false);
  });
});
