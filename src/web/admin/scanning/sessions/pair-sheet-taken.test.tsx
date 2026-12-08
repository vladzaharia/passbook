import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScanningDevice } from '@/shared/contracts/scanning-sessions.ts';
import { setStepUpSession } from '@/web/lib/step-up.ts';
import { installDomShims, json, stubFetch } from '@/web/lib/test-utils.tsx';
import { pairing } from '../setup/test-fixtures.ts';
import { PairSheet } from './pair-sheet.tsx';
import { managedSession } from './test-fixtures.ts';

const row = (id: string, type: ScanningDevice['type'] = 'scanner') =>
  Object.assign(structuredClone(managedSession.devices[0]) as ScanningDevice, {
    id,
    name: `Row ${id}`,
    paired: false,
    revoked: false,
    signIn: 'paired' as const,
    type,
  });

function setup(opts: { failMint?: string[]; pairedIds?: string[] } = {}) {
  const calls: string[] = [];
  let made = 0;
  const handlers: Record<string, (url: URL, init?: RequestInit) => Response> = {
    '/api/v1/scanning-sessions/session-1/devices': () => {
      made += 1;
      calls.push(`create ${made}`);
      return json({ ...row(`new-${made}`), pairing: pairing('ABCDEFGHJK') }, 201);
    },
  };
  for (const id of ['dev-1', 'dev-2', 'new-1', 'new-2']) {
    handlers[`/api/v1/scanners/${id}/pairing`] = (_url, init) => {
      if (init?.method === 'POST') {
        calls.push(`mint ${id}`);
        return opts.failMint?.includes(id)
          ? json({ error: 'x' }, 500)
          : json(pairing('ABCDEFGHJK'));
      }
      return opts.pairedIds?.includes(id)
        ? json({ state: 'paired', device: { label: 'Safari', at: Date.now() } })
        : json({ state: 'waiting', device: null });
    };
  }
  stubFetch(handlers);
  return calls;
}

function view(devices: ScanningDevice[]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const ui = (list: ScanningDevice[]) => (
    <QueryClientProvider client={client}>
      <PairSheet
        sessionId="session-1"
        session={{ ...managedSession, devices: list }}
        onClose={() => {}}
        pollMs={20}
      />
    </QueryClientProvider>
  );
  return { ...render(ui(devices)), ui };
}

beforeEach(() => installDomShims());
afterEach(() => {
  vi.unstubAllGlobals();
  setStepUpSession(null);
});

describe('PairSheet row choice', () => {
  it('does not mint again on a row it created and just paired, under a stale session', async () => {
    const calls = setup({ pairedIds: ['new-1'] });
    const { rerender, ui } = view([]);
    await waitFor(() => expect(calls).toContain('create 1'));
    // The refetched session lists the created row, still unpaired.
    rerender(ui([row('new-1')]));
    await waitFor(() => expect(calls).toContain('create 2'));
    expect(calls).not.toContain('mint new-1');
  });

  it('skips a spare that is not a Scanner', async () => {
    const calls = setup();
    view([row('dev-1', 'operator')]);
    await waitFor(() => expect(calls).toContain('create 1'));
    expect(calls).not.toContain('mint dev-1');
  });

  it('names the slot after the spare row', async () => {
    setup();
    view([row('dev-1')]);
    expect(await screen.findByText('Row dev-1')).toBeInTheDocument();
  });

  it('moves on to the next spare, then to create, after a mint fails', async () => {
    const calls = setup({ failMint: ['dev-1'] });
    view([row('dev-1'), row('dev-2')]);
    await screen.findByText('Try again');
    expect(calls).toEqual(['mint dev-1']);
    screen.getByRole('button', { name: 'Try again' }).click();
    await waitFor(() => expect(calls).toContain('mint dev-2'));
    expect(calls.filter((c) => c === 'mint dev-1')).toHaveLength(1);
  });
});
