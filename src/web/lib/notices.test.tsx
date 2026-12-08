import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HOUR, NOW, notice } from './notice-fixtures.ts';
import {
  claimOutageAlert,
  type OrgNotice,
  pickBanner,
  resetOutageAlert,
  sheetOrder,
  useDismissNotice,
  useOrgNotices,
} from './notices.ts';
import { json, problem, stubFetch } from './test-utils.tsx';

const resolved = (id: string, ago: number, over: Partial<OrgNotice> = {}) =>
  notice(id, { status: 'resolved', resolvedAt: NOW - ago, updatedAt: NOW - ago, ...over });

function wrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Wrap = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, Wrap };
}

afterEach(() => {
  vi.unstubAllGlobals();
  resetOutageAlert();
});

describe('banner pick order', () => {
  it('takes the most severe open note, then the newest update', () => {
    const list = [
      notice('a', { impact: 'notice' }),
      notice('b', { impact: 'degraded', updatedAt: NOW - 5 * HOUR }),
      notice('c', { impact: 'degraded', updatedAt: NOW - HOUR }),
      notice('d', { impact: 'outage', updatedAt: NOW - 9 * HOUR }),
    ];
    const pick = pickBanner(list, NOW);
    expect(pick?.notice.id).toBe('d');
    expect(pick?.more).toBe(3);
    expect(
      pickBanner(
        list.filter((n) => n.id !== 'd'),
        NOW,
      )?.notice.id,
    ).toBe('c');
  });

  it('skips dismissed notes but never an open outage', () => {
    const list = [
      notice('a', { impact: 'degraded', dismissed: true }),
      notice('b', { impact: 'notice' }),
    ];
    expect(pickBanner(list, NOW)?.notice.id).toBe('b');
    const outage = notice('o', { impact: 'outage', dismissed: true, dismissible: false });
    expect(pickBanner([outage], NOW)?.notice.id).toBe('o');
  });

  it('falls back to a note resolved in the last 24 hours, newest first', () => {
    const list = [
      resolved('old', 30 * HOUR),
      resolved('r1', 5 * HOUR),
      resolved('r2', 2 * HOUR),
      resolved('gone', HOUR, { dismissed: true }),
    ];
    const pick = pickBanner(list, NOW);
    expect(pick?.notice.id).toBe('r2');
    expect(pick?.more).toBe(1);
  });

  it('prefers an open note over a resolved one, and shows nothing when nothing applies', () => {
    expect(
      pickBanner([resolved('r', HOUR), notice('o', { impact: 'notice' })], NOW)?.notice.id,
    ).toBe('o');
    expect(pickBanner([resolved('old', 30 * HOUR)], NOW)).toBeNull();
    expect(pickBanner([], NOW)).toBeNull();
  });

  it('orders the sheet open by severity, then resolved', () => {
    const ids = sheetOrder([
      resolved('r', HOUR),
      notice('n', { impact: 'notice' }),
      notice('o', { impact: 'outage' }),
    ]).map((n) => n.id);
    expect(ids).toEqual(['o', 'n', 'r']);
  });

  it('alerts only for the first outage of a session', () => {
    expect(claimOutageAlert('a')).toBe(true);
    expect(claimOutageAlert('a')).toBe(true);
    expect(claimOutageAlert('b')).toBe(false);
  });
});

describe('org notices queries', () => {
  it('asks for the org in scope and keeps each org apart', async () => {
    const fetchMock = stubFetch({
      '/api/v1/orgs/org-a/notices': () => json({ items: [notice('a1')] }),
      '/api/v1/orgs/org-b/notices': () => json({ items: [notice('b1')] }),
    });
    const { Wrap } = wrapper();
    const a = renderHook(() => useOrgNotices('org-a'), { wrapper: Wrap });
    const b = renderHook(() => useOrgNotices('org-b'), { wrapper: Wrap });
    await waitFor(() => expect(a.result.current.data?.[0]?.id).toBe('a1'));
    await waitFor(() => expect(b.result.current.data?.[0]?.id).toBe('b1'));
    const paths = fetchMock.mock.calls.map(([u]) => String(u));
    expect(paths.sort()).toEqual(['/api/v1/orgs/org-a/notices', '/api/v1/orgs/org-b/notices']);
  });

  it('does not ask without an org', () => {
    const fetchMock = stubFetch({});
    const { Wrap } = wrapper();
    renderHook(() => useOrgNotices(undefined), { wrapper: Wrap });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('dismissal', () => {
  const seed = (client: QueryClient, items: OrgNotice[]) =>
    client.setQueryData(['orgs', 'org-a', 'notices'], { items });

  it('closes the note at once and sends the latest update id', async () => {
    let body: unknown;
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    stubFetch({
      '/api/v1/orgs/org-a/notices/n1/dismissal': async (_u, init) => {
        body = JSON.parse(String(init?.body));
        await gate;
        return new Response(null, { status: 204 });
      },
    });
    const { client, Wrap } = wrapper();
    seed(client, [notice('n1')]);
    const { result } = renderHook(() => useDismissNotice('org-a'), { wrapper: Wrap });
    act(() => result.current.mutate(notice('n1')));
    await waitFor(() =>
      expect(
        client.getQueryData<{ items: OrgNotice[] }>(['orgs', 'org-a', 'notices'])?.items[0]
          ?.dismissed,
      ).toBe(true),
    );
    release();
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(body).toEqual({ updateId: 'n1-u1' });
  });

  it('refetches on a 409 so the newer update shows', async () => {
    const newer = notice('n1', {
      updates: [
        {
          id: 'n1-u2',
          status: 'monitoring',
          impact: 'degraded',
          body: 'Fix out.',
          postedAt: NOW,
          editedAt: null,
        },
        ...notice('n1').updates,
      ],
    });
    const fetchMock = stubFetch({
      '/api/v1/orgs/org-a/notices/n1/dismissal': () => problem(409, 'NOTICE_CHANGED', 'Changed.'),
      '/api/v1/orgs/org-a/notices': () => json({ items: [newer] }),
    });
    const { client, Wrap } = wrapper();
    seed(client, [notice('n1')]);
    const list = renderHook(() => useOrgNotices('org-a'), { wrapper: Wrap });
    const { result } = renderHook(() => useDismissNotice('org-a'), { wrapper: Wrap });
    await waitFor(() => expect(list.result.current.data).toBeDefined());
    act(() => result.current.mutate(notice('n1')));
    await waitFor(() => expect(result.current.isError).toBe(true));
    await waitFor(() => expect(list.result.current.data?.[0]?.updates[0]?.id).toBe('n1-u2'));
    expect(list.result.current.data?.[0]?.dismissed).toBe(false);
    expect(
      fetchMock.mock.calls.filter(([u]) => String(u).endsWith('/notices')).length,
    ).toBeGreaterThan(0);
  });
});
