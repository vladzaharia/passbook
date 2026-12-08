import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScanningDevice } from '@/shared/contracts/scanning-sessions.ts';
import { setStepUpSession } from '@/web/lib/step-up.ts';
import { installDomShims, json, stubFetch } from '@/web/lib/test-utils.tsx';
import { pairing } from '../setup/test-fixtures.ts';
import { PairSheet } from './pair-sheet.tsx';
import { managedSession } from './test-fixtures.ts';

const spare = Object.assign(structuredClone(managedSession.devices[0]) as ScanningDevice, {
  id: 'dev-1',
  name: 'Front desk 1',
  paired: false,
  revoked: false,
  signIn: 'paired' as const,
  type: 'scanner' as const,
});

function setup() {
  const calls: string[] = [];
  stubFetch({
    '/api/v1/scanning-sessions/session-1/devices': () => {
      calls.push('create');
      return json({ error: 'FEATURE_LIMIT_REACHED' }, 403);
    },
    '/api/v1/scanners/dev-1/pairing': (_url, init) => {
      if (init?.method === 'POST') {
        calls.push('mint dev-1');
        return json(pairing('ABCDEFGHJK'));
      }
      return json({ state: 'waiting', device: null });
    },
    '/api/v1/scanners/dev-1/revoke': () => {
      calls.push('revoke dev-1');
      return json({ id: 'dev-1' });
    },
  });
  return calls;
}

beforeEach(() => installDomShims());
afterEach(() => {
  vi.unstubAllGlobals();
  setStepUpSession(null);
});

describe('PairSheet with an unpaired device', () => {
  it('pairs the existing row and creates nothing, keeping it on close', async () => {
    const calls = setup();
    const onClose = vi.fn();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <PairSheet
          sessionId="session-1"
          session={{ ...managedSession, devices: [spare] }}
          onClose={onClose}
          pollMs={20}
        />
      </QueryClientProvider>,
    );
    expect(await screen.findByText('ABCDE-FGHJK')).toBeInTheDocument();
    await userEvent
      .setup()
      .click(screen.getAllByRole('button', { name: 'Close' }).at(-1) as HTMLElement);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(calls).toContain('mint dev-1');
    expect(calls).not.toContain('create');
    expect(calls).not.toContain('revoke dev-1');
  });
});
