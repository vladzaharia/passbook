import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type FetchHandler, json, problem, renderApp } from '@/web/lib/test-utils.tsx';
import { appliedResult, appOptions, factHandlers, pairing, setupRoute } from './test-fixtures.ts';

beforeEach(() => {
  window.scrollTo = vi.fn();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function reachDone(handlers: Record<string, FetchHandler>) {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  await renderApp('/admin/o/o1/scanning/setup?preset=event_night', {
    ...appOptions,
    handlers: { ...factHandlers, '/api/v1/scanning-sessions/setup': setupRoute(), ...handlers },
  });
  await screen.findByRole('textbox', { name: /Door name/ });
  const next = (name = 'Next') => user.click(screen.getByRole('button', { name }));
  await next();
  await user.click(await screen.findByRole('radio', { name: 'Any pass type' }));
  await next();
  await next();
  await next();
  await next();
  await user.click(await screen.findByRole('button', { name: 'Set up' }));
  await screen.findByRole('heading', { name: 'Front desk is ready' });
  return { user };
}

const code = (c: string) => screen.getByRole('img', { name: new RegExp(c.split('').join(' ')) });
const tick = () => act(() => vi.advanceTimersByTimeAsync(2100));
const waiting = () => json({ state: 'waiting', device: null });
const replayed = () =>
  appliedResult({
    replayed: true,
    staff: [{ id: 'st-1', name: 'Sam Ortiz', role: 'manager', pin: null }],
    sessions: [
      {
        id: 's-new',
        ref: 'door-1',
        name: 'Front desk',
        devices: [
          { id: 'dev-1', name: 'Front desk 1', pairing: null },
          { id: 'dev-2', name: 'Front desk 2', pairing: null },
        ],
      },
    ],
  });

describe('Done', () => {
  it('holds the PINs until "I saved it", each device with its own code', async () => {
    const { user } = await reachDone({
      '/api/v1/scanners/dev-1/pairing': waiting,
      '/api/v1/scanners/dev-2/pairing': waiting,
    });
    expect(screen.getByText('482913')).toBeInTheDocument();
    expect(screen.getByText('730561')).toBeInTheDocument();
    expect(code('ABCDEFGHJK')).toBeInTheDocument();
    expect(code('KLMNPQRSTU')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Front desk 2' })).toBeInTheDocument();
    expect(screen.getByText('0 of 2 paired')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Open the session/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'I saved it' }));
    expect(screen.queryByText('482913')).toBeNull();
    expect(screen.getByRole('button', { name: /Open the session/ })).toBeInTheDocument();
  });

  it('counts a partial pairing and links to the session when all are paired', async () => {
    let second = false;
    await reachDone({
      '/api/v1/scanners/dev-1/pairing': () =>
        json({ state: 'paired', device: { label: 'Safari on iPhone', at: Date.now() } }),
      '/api/v1/scanners/dev-2/pairing': () =>
        second
          ? json({ state: 'paired', device: { label: 'Chrome on iPad', at: Date.now() } })
          : waiting(),
    });
    await tick();
    expect(await screen.findByText('1 of 2 paired')).toBeInTheDocument();
    expect(screen.getByTestId('paired-dev-1')).toBeInTheDocument();
    expect(code('KLMNPQRSTU')).toBeInTheDocument();
    second = true;
    await tick();
    expect(await screen.findByText('2 of 2 paired')).toBeInTheDocument();
  });

  it('after a replay: no PINs, a New code for each device', async () => {
    let made = 0;
    const { user } = await reachDone({
      '/api/v1/scanning-sessions/setup': setupRoute(() => json(replayed())),
      '/api/v1/scanners/dev-1/pairing': (_url, i) => {
        if (i?.method === 'POST') {
          made++;
          return json(pairing('ZZZZZYYYYY'));
        }
        return waiting();
      },
    });
    expect(screen.getByText('0 of 2 paired')).toBeInTheDocument();
    expect(screen.getByText(/PINs were shown already/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'I saved it' })).toBeNull();
    const buttons = screen.getAllByRole('button', { name: 'New code' });
    expect(buttons).toHaveLength(2);
    await user.click(buttons[0] as HTMLElement);
    expect(await screen.findByRole('img', { name: /Z Z Z Z Z Y Y Y Y Y/ })).toBeInTheDocument();
    expect(made).toBe(1);
  });

  it('keeps the button when a new code fails', async () => {
    const { user } = await reachDone({
      '/api/v1/scanning-sessions/setup': setupRoute(() => json(replayed())),
      '/api/v1/scanners/dev-1/pairing': (_url, i) =>
        i?.method === 'POST' ? problem(500, 'internal', 'Try again.') : waiting(),
    });
    const [first] = screen.getAllByRole('button', { name: 'New code' });
    await user.click(first as HTMLElement);
    expect(await screen.findAllByRole('button', { name: 'New code' })).toHaveLength(2);
    expect(screen.queryByRole('img', { name: /Pairing code/ })).toBeNull();
  });

  it('hides a spent code and offers a new one', async () => {
    let renewed = false;
    const { user } = await reachDone({
      '/api/v1/scanning-sessions/setup': setupRoute(() =>
        json(
          appliedResult({
            staff: [],
            sessions: [
              {
                id: 's-new',
                ref: 'door-1',
                name: 'Front desk',
                devices: [
                  {
                    id: 'dev-1',
                    name: 'Front desk 1',
                    pairing: pairing('ABCDEFGHJK', Date.now() - 1),
                  },
                ],
              },
            ],
          }),
        ),
      ),
      '/api/v1/scanners/dev-1/pairing': (_url, i) => {
        if (i?.method === 'POST') {
          renewed = true;
          return json(pairing('ZZZZZYYYYY'));
        }
        return renewed ? waiting() : json({ state: 'expired', device: null });
      },
    });
    expect(screen.queryByRole('button', { name: 'I saved it' })).toBeNull();
    expect(screen.queryByRole('img', { name: /A B C D E F G H J K/ })).toBeNull();
    await user.click(await screen.findByRole('button', { name: 'New code' }));
    expect(await screen.findByRole('img', { name: /Z Z Z Z Z Y Y Y Y Y/ })).toBeInTheDocument();
  });
});
