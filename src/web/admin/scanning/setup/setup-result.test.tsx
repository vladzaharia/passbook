import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type FetchHandler, json, renderApp } from '@/web/lib/test-utils.tsx';
import { appliedResult, appOptions, factHandlers, pairing, setupRoute } from './test-fixtures.ts';

beforeEach(() => {
  window.scrollTo = vi.fn();
});
afterEach(() => vi.unstubAllGlobals());

async function reachDone(handlers: Record<string, FetchHandler>) {
  const user = userEvent.setup();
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

const code = (c: string) => screen.getByRole('img', { name: `Code: ${c.split('').join(' ')}` });

describe('Done', () => {
  it('shows one code, the PINs once, and the live count', async () => {
    await reachDone({
      '/api/v1/scanners/dev-1/pairing': () => json({ state: 'waiting', device: null }),
    });
    expect(code('ABCDEFGHJK')).toBeInTheDocument();
    expect(screen.getByText('0 of 2 paired')).toBeInTheDocument();
    expect(screen.getByText('Hand out the PINs')).toBeInTheDocument();
    expect(screen.getByText('482913')).toBeInTheDocument();
    expect(screen.getByText('730561')).toBeInTheDocument();
    expect(screen.getByText(/Expires/)).toBeInTheDocument();
  });

  it('moves to the next device, then to the link when all are paired', async () => {
    const at = Date.now();
    await reachDone({
      '/api/v1/scanners/dev-1/pairing': () =>
        json({ state: 'paired', device: { label: 'Safari on iPhone', at } }),
      '/api/v1/scanners/dev-2/pairing': () =>
        json({ state: 'paired', device: { label: 'Chrome on iPad', at } }),
    });
    expect(await screen.findByText('2 of 2 paired', {}, { timeout: 12_000 })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Open the session/ })).toBeInTheDocument();
  }, 20_000);

  it('asks for a new code once one is spent', async () => {
    let made = 0;
    const { user } = await reachDone({
      '/api/v1/scanning-sessions/setup': setupRoute(() =>
        json(
          appliedResult({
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
          made++;
          return json(pairing('ZZZZZYYYYY'));
        }
        return json({ state: 'expired', device: null });
      },
    });
    await user.click(await screen.findByRole('button', { name: 'New code' }));
    expect(
      await screen.findByRole('img', { name: /Code: Z Z Z Z Z Y Y Y Y Y/ }),
    ).toBeInTheDocument();
    expect(made).toBe(1);
  });
});
