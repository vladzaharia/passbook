import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LiveCode } from './live-code.tsx';
import type { TileClock } from './use-holder-live.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

function fakeClock() {
  let t = 0;
  let id = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const clock: TileClock = {
    now: () => t,
    setTimer: (fn, ms) => {
      timers.set(id, { at: t + ms, fn });
      return id++;
    },
    clearTimer: (h) => void timers.delete(h as number),
  };
  async function advance(ms: number) {
    const end = t + ms;
    for (;;) {
      const next = [...timers.entries()].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > end) break;
      timers.delete(next[0]);
      t = next[1].at;
      await act(async () => {
        next[1].fn();
      });
    }
    t = end;
  }
  return { clock, advance };
}

const SVG = '<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>';
const ok = (validForMs = 100_000) =>
  new Response(JSON.stringify({ svg: SVG, refreshInMs: 60_000, validForMs }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
const status = (s: number, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ title: 'x', status: s }), {
    status: s,
    headers: { 'content-type': 'application/problem+json', ...headers },
  });

function setup(responses: Array<() => Response>, intervalS?: number) {
  let n = 0;
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      calls.push(url);
      return (responses[Math.min(n++, responses.length - 1)] as () => Response)();
    }),
  );
  const f = fakeClock();
  const view = render(<LiveCode passId="p1" clock={f.clock} intervalS={intervalS} />);
  return { ...f, calls, view };
}

describe('LiveCode', () => {
  it('draws the code as an image with an SVG data URI', async () => {
    const { calls } = setup([() => ok()]);
    const img = await screen.findByRole('img', { name: 'LiveCode' });
    expect(img.getAttribute('src')).toMatch(/^data:image\/svg\+xml/);
    expect(calls).toEqual(['/api/v1/me/passes/p1/code']);
    expect(screen.getByText('1:00')).toBeVisible();
  });

  it('shows the LiveCode lockup, 24 px, under the code', async () => {
    const { view } = setup([() => ok()]);
    await screen.findByRole('img', { name: 'LiveCode' });
    const lockup = view.container.querySelector('section > div:last-child svg');
    expect(lockup?.getAttribute('height')).toBe('24');
    expect(lockup?.getAttribute('aria-hidden')).toBe('true');
  });

  it('never counts down past the rotation interval, even when the code stays valid longer', async () => {
    const reply = () =>
      new Response(JSON.stringify({ svg: SVG, refreshInMs: 61_500, validForMs: 165_000 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    setup([reply], 60);
    await screen.findByRole('img', { name: 'LiveCode' });
    expect(screen.getByText('1:00')).toBeVisible();
    expect(screen.queryByText('2:45')).toBeNull();
  });

  it('dims a stale code with Code expired and Retry, then recovers on Retry', async () => {
    const t = setup([() => ok(20_000), () => ok()]);
    const img = await screen.findByRole('img', { name: 'LiveCode' });
    await t.advance(20_000);
    expect(screen.getByRole('status')).toHaveTextContent('Code expired');
    expect(img.className).toContain('opacity-[.12]');
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await screen.findByText('1:00');
    expect(screen.getByRole('status')).not.toHaveTextContent('Code expired');
  });

  it('says Offline when the browser is offline', async () => {
    const t = setup([() => ok(20_000), () => ok()]);
    await screen.findByRole('img', { name: 'LiveCode' });
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await t.advance(20_000);
    expect(screen.getByRole('status')).toHaveTextContent('Offline');
    vi.restoreAllMocks();
  });

  it('keeps the code on a refusal and waits out Retry-After', async () => {
    const t = setup([() => ok(150_000), () => status(429, { 'retry-after': '30' }), () => ok()]);
    await screen.findByRole('img', { name: 'LiveCode' });
    await t.advance(60_000);
    expect(t.calls).toHaveLength(2);
    expect(screen.getByRole('status')).not.toHaveTextContent('Offline');
    await t.advance(29_000);
    expect(t.calls).toHaveLength(2);
    await t.advance(1000);
    expect(t.calls).toHaveLength(3);
  });

  it('reloads once on a 404, then goes stale with Retry', async () => {
    const reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload });
    const t = setup([() => status(404)]);
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(t.calls).toHaveLength(1);
    t.view.unmount();
    const t2 = setup([() => status(404)]);
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Code expired'));
    expect(t2.calls).toHaveLength(1);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('says Reconnecting while a refresh fails and keeps the code', async () => {
    const t = setup([() => ok(150_000), () => status(500)]);
    await screen.findByRole('img', { name: 'LiveCode' });
    await t.advance(60_000);
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Reconnecting'));
    expect(screen.getByRole('img', { name: 'LiveCode' })).toBeVisible();
  });

  it('caps the countdown at the interval when the server says refresh now', async () => {
    const reply = () =>
      new Response(JSON.stringify({ svg: SVG, refreshInMs: 0, validForMs: 165_000 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    setup([reply], 60);
    await screen.findByRole('img', { name: 'LiveCode' });
    expect(screen.queryByText('2:45')).toBeNull();
    expect(screen.getByText('0:00')).toBeVisible();
  });

  it('sizes the bar against the whole interval, so a tile opened mid-step starts part-full', async () => {
    const reply = () =>
      new Response(JSON.stringify({ svg: SVG, refreshInMs: 15_000, validForMs: 165_000 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    const { advance } = setup([reply], 60);
    await screen.findByRole('img', { name: 'LiveCode' });
    await advance(5000);
    const bar = document.querySelector<HTMLElement>('.origin-left');
    expect(bar?.style.transform).toBe('scaleX(0.166667)');
  });

  it('sends same-origin credentials', async () => {
    setup([() => ok()]);
    await screen.findByRole('img', { name: 'LiveCode' });
    const init = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0]?.[1];
    expect(init).toMatchObject({ credentials: 'same-origin' });
  });
});
