import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HolderLiveClock } from '@/shared/holder-live.ts';
import '../lib/test-utils.tsx';
import { LiveCode } from './live-code.tsx';

afterEach(() => vi.unstubAllGlobals());

function fakeClock() {
  let t = 0;
  let id = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const clock: HolderLiveClock = {
    now: () => t,
    setTimeout: (fn, ms) => {
      timers.set(id, { at: t + ms, fn });
      return id++;
    },
    clearTimeout: (h) => void timers.delete(h as number),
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

function setup(responses: Array<() => Response>) {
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
  const view = render(<LiveCode passId="p1" clock={f.clock} />);
  return { ...f, calls, view };
}

describe('LiveCode', () => {
  it('draws the code as an image with an SVG data URI', async () => {
    const { calls } = setup([() => ok()]);
    const img = await screen.findByRole('img', { name: 'Live code' });
    expect(img.getAttribute('src')).toMatch(/^data:image\/svg\+xml/);
    expect(calls).toEqual(['/api/v1/me/passes/p1/code']);
    expect(screen.getByText('1:40')).toBeVisible();
  });

  it('blurs a stale code with Offline and Retry, then recovers on Retry', async () => {
    const t = setup([() => ok(20_000), () => ok()]);
    const img = await screen.findByRole('img', { name: 'Live code' });
    await t.advance(20_000);
    expect(screen.getByText('Offline')).toBeVisible();
    expect(img.className).toContain('blur');
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await screen.findByText('1:40');
    expect(screen.queryByText('Offline')).toBeNull();
  });

  it('keeps the code on a refusal and waits out Retry-After', async () => {
    const t = setup([() => ok(150_000), () => status(429, { 'retry-after': '30' }), () => ok()]);
    await screen.findByRole('img', { name: 'Live code' });
    await t.advance(60_000);
    expect(t.calls).toHaveLength(2);
    expect(screen.queryByText('Offline')).toBeNull();
    await t.advance(29_000);
    expect(t.calls).toHaveLength(2);
    await t.advance(1000);
    expect(t.calls).toHaveLength(3);
  });

  it('renders nothing for a pass that does not roll', async () => {
    const t = setup([() => status(404)]);
    await vi.waitFor(() => expect(screen.queryByRole('region', { name: 'Live code' })).toBeNull());
    await t.advance(300_000);
    expect(t.calls).toHaveLength(1);
  });
});
