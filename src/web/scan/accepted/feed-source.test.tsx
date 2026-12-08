import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AcceptedPasses } from '../../../shared/contracts/scan-accepted.ts';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { DEMO_QUAD_CODE } from '../../../shared/quad-code.ts';
import type { ScanApi } from '../api/scan-api.ts';
import { acceptedPassesOf, feedSource } from './feed-source.ts';
import fixture from './forms-fixture.json' with { type: 'json' };
import { getAcceptedSource, setAcceptedSource, useAcceptedSource } from './source.ts';
import { useAcceptedPasses } from './use-accepted-passes.ts';
import { useAcceptedFeed } from './use-feed-source.ts';

const ticket = (code: string) => ({
  ...(fixture.card as Record<string, unknown>),
  code,
});
const feed = (withPrints: boolean): AcceptedPasses =>
  ({
    mode: 'live',
    org: { name: 'Org', color: '#123456' },
    holder: 'Sample Holder',
    timeZone: 'America/Los_Angeles',
    now: '2026-12-05T18:00:00.000Z',
    templates: [
      {
        id: 't1',
        name: 'Day pass',
        passJson: fixture.passJson,
        view: fixture.view,
        ...(withPrints ? { card: ticket('ABCD') } : {}),
      },
      { id: 't2', name: 'Guest pass', passJson: fixture.passJson, view: fixture.view },
    ],
  }) as unknown as AcceptedPasses;

const session = (type: string | undefined, id = 's1') =>
  ({ scanner: { id, type } }) as unknown as ScanSession;
const apiOf = () => ({ acceptedPasses: vi.fn(async () => feed(true)) }) as unknown as ScanApi;

afterEach(() => setAcceptedSource(null));

describe('accepted passes feed source', () => {
  it('maps each template through formsOf, with a Date for now', () => {
    const [a, b] = acceptedPassesOf(feed(true));
    expect(a?.forms).toEqual(['wallet', 'email', 'page', 'card']);
    expect(b?.forms).toEqual(['wallet', 'email', 'page']);
    expect(a?.data.now).toBeInstanceOf(Date);
    expect(a?.data.now.toISOString()).toBe('2026-12-05T18:00:00.000Z');
    expect(a?.data.org).toEqual({ name: 'Org', color: '#123456' });
    expect(a?.data.template).toBe('Day pass');
    expect(a?.data.card?.quad).toBe(DEMO_QUAD_CODE);
  });

  it('loads through the api with the abort signal', async () => {
    const api = apiOf();
    const ctl = new AbortController();
    const passes = await feedSource(api).load(ctl.signal);
    expect(passes.map((p) => p.id)).toEqual(['t1', 't2']);
    expect(api.acceptedPasses).toHaveBeenCalledWith({ signal: ctl.signal });
  });

  it.each(['scanner', 'operator'])('is installed for a %s device', (type) => {
    renderHook(() => useAcceptedFeed(apiOf(), session(type)));
    expect(getAcceptedSource()).not.toBeNull();
  });

  it.each(['customer', 'monitor', 'kiosk', undefined])('is not installed for %s', (type) => {
    renderHook(() => useAcceptedFeed(apiOf(), session(type)));
    expect(getAcceptedSource()).toBeNull();
  });

  it('is not installed before pairing and is removed on unpair or a type switch', () => {
    const api = apiOf();
    const { rerender } = renderHook(({ s }) => useAcceptedFeed(api, s), {
      initialProps: { s: null as ScanSession | null },
    });
    expect(getAcceptedSource()).toBeNull();
    rerender({ s: session('scanner') });
    expect(getAcceptedSource()).not.toBeNull();
    rerender({ s: session('customer') });
    expect(getAcceptedSource()).toBeNull();
    rerender({ s: session('operator') });
    expect(getAcceptedSource()).not.toBeNull();
    rerender({ s: null });
    expect(getAcceptedSource()).toBeNull();
  });

  it('installs a fresh source when the mode or the template scope changes, and the list reloads', async () => {
    const api = apiOf();
    const scoped = (mode: string, ids: string[]) =>
      ({
        scanner: { id: 's1', type: 'scanner', mode },
        templates: ids.map((id) => ({ id })),
      }) as unknown as ScanSession;
    const { result, rerender } = renderHook(
      ({ s }) => {
        useAcceptedFeed(api, s);
        return useAcceptedPasses(useAcceptedSource(), true);
      },
      { initialProps: { s: scoped('live', ['t1']) } },
    );
    await waitFor(() => expect(result.current.state.status).toBe('ready'));
    const first = getAcceptedSource();
    expect(api.acceptedPasses).toHaveBeenCalledTimes(1);
    rerender({ s: scoped('live', ['t1']) });
    expect(getAcceptedSource()).toBe(first);
    rerender({ s: scoped('test', ['t1']) });
    expect(getAcceptedSource()).not.toBe(first);
    await waitFor(() => expect(api.acceptedPasses).toHaveBeenCalledTimes(2));
    const second = getAcceptedSource();
    rerender({ s: scoped('test', ['t1', 't2']) });
    expect(getAcceptedSource()).not.toBe(second);
    await waitFor(() => expect(api.acceptedPasses).toHaveBeenCalledTimes(3));
  });
});
