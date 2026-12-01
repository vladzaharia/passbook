import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetTokens, keysChanged } from '../host/token.ts';
import { LogsTool } from './logs-tool.tsx';

vi.mock('../host/tool-host.tsx', async (orig) => ({
  ...(await orig<typeof import('../host/tool-host.tsx')>()),
  useOptionalToolHost: () => ({ context: { orgId: 'nw', kind: 'sandbox' } }),
}));
vi.mock('../../lib/session.ts', () => ({
  useMemberships: () => ({ data: { items: [{ orgId: 'nw', capabilities: ['org:read'] }] } }),
}));

import { entry, page, reset, Scoped, stubApi, wideWindow } from './test-support.tsx';

beforeEach(() => {
  reset();
  wideWindow();
});
afterEach(() => {
  cleanup();
  forgetTokens();
  vi.unstubAllGlobals();
});

describe('Logs after a key is made', () => {
  it('a read that failed on the 409 reads again, with the new key, and lists the calls', async () => {
    const opts = { lists: [page([entry(1)])], status: 409 as number | undefined };
    const calls = stubApi(opts);
    render(
      <Scoped>
        <LogsTool />
      </Scoped>,
    );
    await screen.findByRole('button', { name: 'Try again' });
    const before = calls.filter((u) => u.includes('/api/v1/request-logs')).length;
    opts.status = undefined;
    act(() => keysChanged('nw'));
    await waitFor(() =>
      expect(calls.filter((u) => u.includes('/api/v1/request-logs')).length).toBeGreaterThan(
        before,
      ),
    );
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull());
  });
});
