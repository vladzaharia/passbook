import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { installDomShims } from '../../../lib/test-utils.tsx';
import { type ToolApi, ToolScopeProvider } from '../../../lib/tool-api.tsx';
import { ConnectionTools } from './tools-panel.tsx';

installDomShims();

const conn = (id: string) => ({ id, name: `Shop ${id}` });
const page = (items: unknown[]) => ({ items, nextCursor: null, hasMore: false });

function fakeApi(routes: Record<string, unknown>) {
  const calls: string[] = [];
  const hit = async (method: string, path: string) => {
    calls.push(`${method} ${path}`);
    const key = Object.keys(routes).find((k) => `${method} ${path}`.startsWith(k));
    if (!key) throw new Error(`no route ${method} ${path}`);
    return routes[key];
  };
  const api = {
    get: (p: string) => hit('GET', p),
    post: (p: string) => hit('POST', p),
    put: (p: string) => hit('PUT', p),
    patch: (p: string) => hit('PATCH', p),
    deleteJson: (p: string) => hit('DELETE', p),
    delete: async (p: string) => void (await hit('DELETE', p)),
    action: async (m: string, p: string) => void (await hit(m, p)),
  } as unknown as ToolApi;
  return { api, calls };
}

function mount(api: ToolApi, mode: 'test' | 'live') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ToolScopeProvider api={api} client="workbench:o1" mode={mode} orgId="o1">
        <ConnectionTools orgId="o1" />
      </ToolScopeProvider>
    </QueryClientProvider>,
  );
}

describe('connection tools', () => {
  it('refuses in a Live context and calls nothing', () => {
    const { api, calls } = fakeApi({});
    mount(api, 'live');
    expect(screen.getByText('Test only')).toBeTruthy();
    expect(calls).toEqual([]);
  });

  it('shows an empty state with no test connection', async () => {
    const { api } = fakeApi({ 'GET /api/v1/connections': page([]) });
    mount(api, 'test');
    expect(await screen.findByText('No test connections')).toBeTruthy();
  });

  it('sends the sample and reports the answer', async () => {
    const { api, calls } = fakeApi({
      'GET /api/v1/connections?': page([]),
      'GET /api/v1/connections': page([conn('c1')]),
      'POST /api/v1/connections/c1/test': { ok: true, durationMs: 12 },
    });
    mount(api, 'test');
    await userEvent.click(await screen.findByRole('button', { name: 'Send sample' }));
    expect((await screen.findByRole('status')).textContent).toBe('Accepted in 12 ms');
    expect(calls).toContain('POST /api/v1/connections/c1/test');
  });

  it('lists links and unlinks one', async () => {
    const link = {
      id: 'l1',
      connectionId: 'c1',
      objectType: 'record',
      externalId: 'CUST_8K2L',
      localId: 'p1',
      role: 'primary',
      state: 'active',
      createdAt: 1,
      updatedAt: 1,
    };
    const { api, calls } = fakeApi({
      'GET /api/v1/connections/c1/links': page([link]),
      'GET /api/v1/connections/c1/ops': page([]),
      'GET /api/v1/connections': page([conn('c1')]),
      'DELETE /api/v1/connections/c1/links/l1': {},
    });
    mount(api, 'test');
    await userEvent.click(await screen.findByRole('radio', { name: 'Links and ops' }));
    expect(await screen.findByText('CUST_8K2L')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Unlink' }));
    await waitFor(() => expect(calls).toContain('DELETE /api/v1/connections/c1/links/l1'));
  });

  it('replays a retained delivery', async () => {
    const { api, calls } = fakeApi({
      'GET /api/v1/connections/c1/webhook-failures': {
        items: [{ id: 'r1', eventRef: '#1041', state: 'failed', errorCode: null, receivedAt: 1 }],
      },
      'POST /api/v1/connections/c1/webhook-failures/r1/replay': { ok: true },
      'GET /api/v1/connections': page([conn('c1')]),
    });
    mount(api, 'test');
    await userEvent.click(await screen.findByRole('radio', { name: 'Replay' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Replay' }));
    await waitFor(() =>
      expect(calls).toContain('POST /api/v1/connections/c1/webhook-failures/r1/replay'),
    );
  });

  it('starts the OAuth flow', async () => {
    const { api } = fakeApi({
      'GET /api/v1/connections': page([conn('c1')]),
      'POST /api/v1/connections/c1/oauth/start': { url: 'https://mock.invalid/auth' },
    });
    mount(api, 'test');
    await userEvent.click(await screen.findByRole('radio', { name: 'OAuth mock' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Run flow' }));
    expect((await screen.findByRole('status')).textContent).toBe('https://mock.invalid/auth');
  });
});
