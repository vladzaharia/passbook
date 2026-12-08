import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installDomShims, json, stubFetch } from '@/web/lib/test-utils.tsx';
import { pairing } from '../setup/test-fixtures.ts';
import { PairDialog } from './scanner-dialogs.tsx';

beforeEach(() => installDomShims());
afterEach(() => vi.unstubAllGlobals());

describe('PairDialog', () => {
  it('asks for one code when strict mode runs its effect twice', async () => {
    let minted = 0;
    const mock = stubFetch({
      '/api/v1/scanners/dev-1/pairing': (_url, init) => {
        if (init?.method === 'POST') {
          minted++;
          return json(pairing('ABCDEFGHJK'));
        }
        return json({ state: 'waiting', device: null });
      },
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <StrictMode>
        <QueryClientProvider client={client}>
          <PairDialog
            scanner={{ id: 'dev-1', name: 'Door', status: 'unpaired' } as never}
            onClose={vi.fn()}
          />
        </QueryClientProvider>
      </StrictMode>,
    );
    await screen.findAllByAltText(/Pairing code for/);
    expect(minted).toBe(1);
    expect(mock.mock.calls.filter(([, i]) => i?.method === 'POST')).toHaveLength(1);
  });
});
