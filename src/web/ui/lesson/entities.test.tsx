import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useApiKeyPages } from '../../admin/api-keys/queries.ts';
import { usePassList } from '../../admin/passes/list-api.ts';
import { useTemplates } from '../../admin/templates/api.ts';
import { rowsOf } from './adapter.ts';
import { adapter as apiKey, setKeysSince } from './entities/api-key.ts';
import { adapter as pass } from './entities/pass.ts';
import { adapter as template } from './entities/template.ts';

const scope = { orgId: 'o1' };
const mocks = vi.hoisted(() => ({
  org: {
    isLoading: false,
    isError: false,
    orgId: 'o1',
    memberships: [] as unknown[],
    membership: { capabilities: ['templates:read', 'passes:read'] },
  },
}));
vi.mock('../../lib/org-filter.tsx', () => ({
  useOrgScope: () => mocks.org,
  useAdminScope: () => ({ kind: 'org', orgId: 'o1' }),
}));

const templateRow = (id: string, name: string) => ({
  id,
  orgId: 'o1',
  orgName: null,
  slug: name.toLowerCase(),
  name,
  description: null,
  origin: 'uploaded',
  status: 'active',
  activeVersion: null,
  styles: ['generic'],
  passCount: 0,
  createdAt: 1,
  updatedAt: 1,
});
const passRow = (id: string, title: string) => ({
  id,
  orgId: 'o1',
  templateId: 't1',
  templateVersion: '1',
  identityId: 'i1',
  serial: id,
  title,
  subtitle: null,
  externalId: null,
  status: 'active',
  version: 1,
  connectionId: null,
  syncErrorCode: null,
  holderEmail: null,
  holderState: 'unassigned',
  ownerUserId: null,
  modifiedAt: 1,
  createdAt: 1,
});
const keyRow = (id: string, name: string) => ({
  id,
  orgId: 'o1',
  name,
  prefix: 'abc',
  scopes: [],
  createdBy: 'u1',
  createdAt: 1,
  lastUsedAt: null,
  expiresAt: null,
  revokedAt: null,
});

/** The rows the server holds, by endpoint; a test changes them to model a mutation. */
const server = {
  templates: [templateRow('t1', 'Gym pass')] as unknown[],
  passes: [passRow('p1', 'Alex')] as unknown[],
  keys: [keyRow('k1', 'Build')] as unknown[],
};
const json = (items: unknown[]) =>
  new Response(JSON.stringify({ items, nextCursor: null, revokedCount: 0 }), {
    headers: { 'content-type': 'application/json' },
  });

let qc: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={qc}>{children}</QueryClientProvider>
);

beforeEach(() => {
  server.templates = [templateRow('t1', 'Gym pass')];
  server.passes = [passRow('p1', 'Alex')];
  server.keys = [keyRow('k1', 'Build')];
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(['session'], { authenticated: true, user: { id: 'u1' } });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const path = new URL(String(input), 'http://localhost').pathname;
      if (path.endsWith('/templates')) return json(server.templates);
      if (path.endsWith('/passes')) return json(server.passes);
      return json(server.keys);
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe('rowsOf', () => {
  it('reads arrays, pages, infinite pages and one detail row', () => {
    const row = { id: 'a' };
    expect(rowsOf([row, 3, null])).toEqual([row]);
    expect(rowsOf({ items: [row, 'x'] })).toEqual([row]);
    expect(rowsOf({ pages: [{ items: [row] }, { items: [{ id: 'b' }] }] })).toEqual([
      row,
      { id: 'b' },
    ]);
    expect(rowsOf(row)).toEqual([row]);
    expect(rowsOf({ id: 4 })).toEqual([]);
    expect(rowsOf(null)).toEqual([]);
    expect(rowsOf('x')).toEqual([]);
  });
});

describe('template adapter', () => {
  it('reads the rows a mounted list holds, then a fresh list after a change', async () => {
    const { result } = renderHook(() => useTemplates({ orgId: 'o1' }), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(template.read(qc, scope).map((r) => r.name)).toEqual(['Gym pass']);

    server.templates = [...server.templates, templateRow('t2', 'Class card')];
    expect((await template.refresh(qc, scope)).map((r) => r.id)).toEqual(['t1', 't2']);
    expect(template.read(qc, scope).map((r) => r.name)).toEqual(['Gym pass', 'Class card']);
  });

  it('sees nothing before a list is cached, and ignores other template queries', () => {
    qc.setQueryData(['admin', 'templates', 'import', 'x', null], { id: 'import-state' });
    expect(template.read(qc, scope)).toEqual([]);
  });
});

describe('template adapter scope', () => {
  it('leaves out built-in templates and other orgs', () => {
    qc.setQueryData(['admin', 'templates', 'list', 'x'], {
      items: [
        templateRow('t1', 'Mine'),
        { ...templateRow('t2', 'Built in'), orgId: null },
        { ...templateRow('t3', 'Theirs'), orgId: 'o2' },
      ],
    });
    expect(template.read(qc, scope).map((r) => r.name)).toEqual(['Mine']);
  });
});

describe('pass adapter', () => {
  it('reads the infinite list the real hook caches, and refreshes', async () => {
    const { result } = renderHook(() => usePassList({ orgId: 'o1' }), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(pass.read(qc, scope).map((r) => r.title)).toEqual(['Alex']);

    server.passes = [...server.passes, passRow('p2', 'Sam')];
    await pass.refresh(qc, scope);
    expect(pass.read(qc, scope).map((r) => r.title)).toEqual(['Alex', 'Sam']);
  });
});

describe('api-key adapter', () => {
  it('reads the key lists the real hook caches, and refreshes', async () => {
    const { result } = renderHook(() => useApiKeyPages('u1', 'o1', 'live'), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(apiKey.read(qc, scope).map((r) => r.name)).toEqual(['Build']);

    server.keys = [...server.keys, keyRow('k2', 'Deploy')];
    await apiKey.refresh(qc, scope);
    expect(apiKey.read(qc, scope).map((r) => r.name)).toEqual(['Build', 'Deploy']);
  });

  it('leaves out other orgs, platform keys, revoked keys and the revoked list', () => {
    qc.setQueryData(['api-keys', 'context', 'u1', 'o1', 'live'], {
      items: [
        keyRow('k1', 'Build'),
        { ...keyRow('k2', 'Elsewhere'), orgId: 'o2' },
        { ...keyRow('k3', 'Platform'), orgId: null },
        { ...keyRow('k4', 'Old'), revokedAt: 5 },
      ],
    });
    qc.setQueryData(['api-keys', 'context', 'u1', 'o1', 'revoked'], {
      items: [keyRow('k5', 'Gone')],
    });
    qc.setQueryData(['api-keys', 'context', 'u1', 'o2', 'live'], {
      items: [{ ...keyRow('k6', 'Other org list'), orgId: 'o2' }],
    });
    expect(apiKey.read(qc, scope).map((r) => r.name)).toEqual(['Build']);
  });

  it("keeps only the signed-in person's keys, newest first", () => {
    qc.setQueryData(['api-keys', 'context', 'u1', 'o1', 'live'], {
      items: [
        { ...keyRow('k1', 'Practice key'), createdAt: 1 },
        { ...keyRow('k2', 'Practice key'), createdBy: 'u2', createdAt: 9 },
        { ...keyRow('k3', 'Practice key'), createdAt: 5 },
      ],
    });
    expect(apiKey.read(qc, scope).map((r) => r.id)).toEqual(['k3', 'k1']);
    qc.setQueryData(['session'], { authenticated: false });
    expect(apiKey.read(qc, scope)).toEqual([]);
  });

  it('ignores an own key made before the lesson started, even from a stale list', () => {
    qc.setQueryData(['api-keys', 'context', 'u1', 'o1', 'live'], {
      items: [
        { ...keyRow('old', 'Practice key'), createdAt: 1000 },
        { ...keyRow('new', 'Practice key'), createdAt: 9000 },
      ],
    });
    setKeysSince(5000);
    try {
      expect(apiKey.read(qc, scope).map((r) => r.id)).toEqual(['new']);
    } finally {
      setKeysSince(0);
    }
  });

  it('counts a row held by two caches once', async () => {
    qc.setQueryData(['api-keys', 'context', 'u1', 'o1', 'live'], {
      items: [keyRow('k1', 'Build')],
    });
    await apiKey.refresh(qc, scope);
    expect(apiKey.read(qc, scope)).toHaveLength(1);
  });
});
