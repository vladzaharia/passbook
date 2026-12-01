import { readFileSync } from 'node:fs';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { installDomShims } from '../../../lib/test-utils.tsx';
import { type ToolApi, ToolScopeProvider } from '../../../lib/tool-api.tsx';
import { ConnectionTools } from './tools-panel.tsx';

installDomShims();

const B = '/api/v1/workbench/connection-tools';
const conn = (id: string) => ({ id, name: `Shop ${id}`, webhook: true, oauth: true });
const delivery = (over: object = {}) => ({
  id: 'd1',
  connection: 'c1',
  event: 'orders/paid',
  ref: '#1041',
  payload: '{}',
  status: 202,
  accepted: true,
  code: null,
  message: null,
  signed: true,
  receivedAt: 1_700_000_000_000,
  durationMs: 3,
  ...over,
});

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
    expect(screen.getByText('Workbench works in Test only')).toBeTruthy();
    expect(calls).toEqual([]);
  });

  it('shows an empty state with no test connection', async () => {
    const { api } = fakeApi({ [`GET ${B}/connections`]: { items: [] } });
    mount(api, 'test');
    expect(await screen.findByText('No connections')).toBeTruthy();
  });

  it('sends the sample, then replays it with a fixed signature', async () => {
    const { api, calls } = fakeApi({
      [`GET ${B}/connections`]: { items: [conn('c1')] },
      [`POST ${B}/sample`]: delivery({ accepted: false, status: 401, code: 'WEBHOOK_SIGNATURE' }),
      [`POST ${B}/replay`]: delivery({ id: 'd2' }),
    });
    mount(api, 'test');
    await userEvent.click(await screen.findByRole('button', { name: 'Send' }));
    expect((await screen.findByRole('status')).textContent).toContain('WEBHOOK_SIGNATURE');
    await userEvent.click(screen.getByRole('radio', { name: 'Replay' }));
    await userEvent.click(
      await screen.findByRole('button', { name: 'Replay with fixed signature' }),
    );
    await waitFor(() => expect(calls).toContain(`POST ${B}/replay`));
    expect(await screen.findAllByText('Accepted')).toHaveLength(1);
  });

  it('lists links and retries a dead op', async () => {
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
    const op = { id: 'o1', kind: 'upsert', objectType: 'record', state: 'dead' };
    const { api, calls } = fakeApi({
      [`GET ${B}/links`]: { items: [link] },
      [`GET ${B}/ops`]: { items: [op] },
      [`GET ${B}/connections`]: { items: [conn('c1')] },
      [`POST ${B}/ops/retry`]: { ...op, state: 'pending' },
    });
    mount(api, 'test');
    await userEvent.click(await screen.findByRole('radio', { name: 'Links and ops' }));
    expect(await screen.findByText('CUST_8K2L')).toBeTruthy();
    await userEvent.click(await screen.findByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(calls).toContain(`POST ${B}/ops/retry`));
  });

  it('runs the OAuth mock', async () => {
    const { api } = fakeApi({
      [`GET ${B}/connections`]: { items: [conn('c1')] },
      [`POST ${B}/oauth`]: {
        outcome: 'refuse',
        state: 'refused',
        code: 'access_denied',
        scopes: [],
        expiresAt: null,
        durationMs: 5,
      },
    });
    mount(api, 'test');
    await userEvent.click(await screen.findByRole('radio', { name: 'OAuth mock' }));
    await userEvent.click(await screen.findByRole('radio', { name: 'Refuse' }));
    await userEvent.click(screen.getByRole('button', { name: 'Run flow' }));
    expect((await screen.findByRole('status')).textContent).toContain('access_denied');
  });

  it('is the one component both hosts mount', () => {
    for (const f of ['../list-page.tsx', '../../../workbench/connections/connections-page.tsx']) {
      const src = readFileSync(new URL(f, import.meta.url), 'utf8');
      expect(src).toMatch(/tools\/tools-panel\.tsx|\.\/tools-panel\.tsx/);
    }
  });
});
