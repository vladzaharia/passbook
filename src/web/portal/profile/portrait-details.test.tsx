import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sessionQuery } from '../../lib/session.ts';
import { sessionFixture } from '../../lib/test-utils.tsx';
import { PortraitDetails } from './portrait-details.tsx';

const etag = `"${'A'.repeat(43)}"`;
afterEach(() => vi.unstubAllGlobals());

describe('private portraits', () => {
  it('releases the blob and closes history on account change without caching the image', async () => {
    const client = new QueryClient();
    const session = sessionFixture('user');
    client.setQueryData(sessionQuery.queryKey, session);
    const read = vi.fn(async (path: string, init: RequestInit) => {
      expect(new Headers(init.headers).get('x-passbook-account')).toBe('u1');
      if (path.endsWith('/photos'))
        return Response.json({
          etag,
          items: [
            {
              id: 'portrait-1',
              operation: 'set',
              changedAt: 1234,
              assurance: 'self',
            },
          ],
        });
      return new Response('png', { headers: { 'content-type': 'image/png' } });
    });
    vi.stubGlobal('fetch', read);
    const revoke = vi.fn();
    const create = vi.fn(() => 'blob:private-photo');
    vi.stubGlobal(
      'URL',
      class extends URL {
        static override createObjectURL = create;
        static override revokeObjectURL = revoke;
      },
    );
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={client}>
        <PortraitDetails editing={false} userId="u1" etag={etag} refresh={async () => {}} />
      </QueryClientProvider>,
    );
    expect(read).not.toHaveBeenCalled();
    await user.click(await screen.findByRole('button', { name: 'Show portrait' }));
    expect(await screen.findByRole('img', { name: 'Your portrait' })).toHaveAttribute(
      'src',
      'blob:private-photo',
    );
    expect(screen.queryByRole('button', { name: 'Replace photo' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Remove photo' })).toBeInTheDocument();
    expect(client.getQueryCache().getAll()).toHaveLength(1);
    await act(async () => {
      client.setQueryData(sessionQuery.queryKey, sessionFixture('anon'));
    });
    await waitFor(() => expect(screen.queryByRole('img', { name: 'Your portrait' })).toBeNull());
    expect(revoke).toHaveBeenCalledWith('blob:private-photo');
  });
});
