import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import { AppProviders } from '@/web/lib/providers.tsx';
import { createQueryClient } from '@/web/lib/query-client.ts';
import { type FetchHandler, json, sessionFixture, stubFetch } from '@/web/lib/test-utils.tsx';
import { PairingFace } from './pairing-face.tsx';
import { pairingFixture } from './test-fixtures.ts';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function renderFace(
  handlers: Record<string, FetchHandler>,
  onClose = vi.fn(),
  extra: Partial<ComponentProps<typeof PairingFace>> = {},
) {
  const fetchMock = stubFetch({
    '/api/v1/session': () => json(sessionFixture('admin')),
    ...handlers,
  });
  const queryClient = createQueryClient();
  queryClient.setDefaultOptions({ queries: { retry: false } });
  const utils = render(
    <AppProviders queryClient={queryClient}>
      <PairingFace
        scanner={{ id: 's1', name: 'Front door', mode: 'live' }}
        pairing={pairingFixture({ code: 'K7QH2M9XTR', expiresAt: Date.now() + 582_000 })}
        onClose={onClose}
        pollMs={20}
        {...extra}
      />
    </AppProviders>,
  );
  return { ...utils, fetchMock, onClose };
}

const polls = (m: ReturnType<typeof stubFetch>) =>
  m.mock.calls.filter(([u]) => String(u).endsWith('/s1/pairing')).length;

// Midday in the org zone: the 10-minute expiry stays on today and reads as a clock time.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.UTC(2026, 11, 4, 20, 0, 0));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('pairing face', () => {
  it('shows the code, the steps and the expiry as a clock time', async () => {
    const { container } = renderFace({
      '/api/v1/scanners/s1/pairing': () => json({ state: 'waiting', device: null }),
    });
    expect(screen.getByText('K7QH2')).toBeInTheDocument();
    expect(screen.getByText('M9XTR')).toBeInTheDocument();
    expect(screen.getByText(/^Expires \d{1,2}:\d\d/)).toBeInTheDocument();
    expect(screen.queryByText(/Expires in/)).toBeNull();
    expect(screen.getAllByText('Waiting for the device…')).toHaveLength(2);
    expect(
      screen.getByText(/Or open the PassBook Scan app\. Installed to the Home Screen/),
    ).toBeInTheDocument();
    expect((await axe(container)).violations).toEqual([]);
  });

  it('polls until the device pairs, then stops and shows the paired view', async () => {
    let n = 0;
    const { fetchMock } = renderFace({
      '/api/v1/scanners/s1/pairing': () =>
        json(
          ++n < 3
            ? { state: 'waiting', device: null }
            : { state: 'paired', device: { label: 'Safari on iPhone', at: Date.now() } },
        ),
    });
    expect(
      await screen.findByRole('heading', { name: 'Front door is paired' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Safari on iPhone · \d{1,2}:\d\d/)).toBeInTheDocument();
    const seen = polls(fetchMock);
    await sleep(150);
    expect(polls(fetchMock)).toBe(seen);
    expect(screen.queryByRole('button', { name: 'Pair this browser' })).toBeNull();
  });

  it('tells its host once when a device pairs and keeps its own view when embedded', async () => {
    const onPaired = vi.fn();
    renderFace(
      {
        '/api/v1/scanners/s1/pairing': () =>
          json({ state: 'paired', device: { label: 'Pixel', at: 1 } }),
      },
      vi.fn(),
      { embedded: true, onPaired },
    );
    await waitFor(() => expect(onPaired).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('Pixel')).toBeNull();
  });

  it('stops polling while the tab is hidden', async () => {
    const { fetchMock } = renderFace({
      '/api/v1/scanners/s1/pairing': () => json({ state: 'waiting', device: null }),
    });
    await waitFor(() => expect(polls(fetchMock)).toBeGreaterThan(1));
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    await sleep(60);
    const seen = polls(fetchMock);
    await sleep(150);
    expect(polls(fetchMock)).toBe(seen);
  });

  it('dims when the code expires, and New code replaces it', async () => {
    const { fetchMock } = renderFace({
      '/api/v1/scanners/s1/pairing': (_url, init) =>
        init?.method === 'POST'
          ? json(pairingFixture({ code: 'ABCDE12345' }))
          : json({ state: 'expired', device: null }),
    });
    expect((await screen.findAllByText('Code expired')).length).toBeGreaterThan(0);
    expect(screen.queryByText('Code')).toBeNull();
    expect(screen.queryByText(/^Expires/)).toBeNull();
    await userEvent.setup().click(screen.getByRole('button', { name: 'New code' }));
    expect(await screen.findByText('ABCDE')).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(
        ([u, i]) => String(u).endsWith('/s1/pairing') && i?.method === 'POST',
      ),
    ).toBe(true);
  });

  it('pairs this browser without ever sending the code', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    let posted = false;
    renderFace({
      '/api/v1/scanners/s1/pairing': () => json({ state: 'waiting', device: null }),
      '/api/v1/scanners/s1/pair-here': (_url, init) => {
        posted = init?.method === 'POST';
        return new Response(null, { status: 204 });
      },
    });
    await userEvent.setup().click(screen.getByRole('button', { name: 'Pair this browser' }));
    await waitFor(() => expect(posted).toBe(true));
    await waitFor(() =>
      expect(open).toHaveBeenCalledWith(`${window.location.origin}/scan`, '_blank', 'noopener'),
    );
  });
});

describe('pairing face for a kiosk', () => {
  it('words every step for the tablet and shows the expiry as a clock time', () => {
    renderFace(
      { '/api/v1/scanners/s1/pairing': () => json({ state: 'waiting', device: null }) },
      vi.fn(),
      { device: 'kiosk' },
    );
    expect(screen.getAllByText('Open the kiosk link').length).toBeGreaterThan(0);
    expect(screen.getAllByText('On the tablet').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Scan this code or type it').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Waiting for the kiosk…').length).toBeGreaterThan(0);
    expect(screen.queryByText(/Home Screen/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Open kiosk here' })).toBeInTheDocument();
    expect(screen.getByText(/^Expires \d{1,2}:\d\d/)).toBeInTheDocument();
    expect(screen.queryByText('On the device')).toBeNull();
    expect(screen.queryByText(/Home Screen/)).toBeNull();
  });
  it('says Paired with the time once the kiosk takes the code', async () => {
    renderFace(
      {
        '/api/v1/scanners/s1/pairing': () =>
          json({ state: 'paired', device: { label: 'Tablet', at: Date.now() } }),
      },
      vi.fn(),
      { device: 'kiosk', embedded: true },
    );
    await waitFor(() =>
      expect(
        screen
          .getAllByRole('status')
          .map((n) => n.textContent)
          .join(' '),
      ).toMatch(/Paired · \d{1,2}:\d\d/),
    );
  });
});
