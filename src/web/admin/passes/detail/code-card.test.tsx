import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PassDetailDto } from '@/shared/contracts/passes.ts';
import { json } from '@/web/lib/test-utils.tsx';
import { calls, renderTags } from '../../tags/test-fixtures.tsx';
import { CodeCard, cadenceLine, spanLabel, walletCadence } from './code-card.tsx';

afterEach(() => vi.restoreAllMocks());

const on = { on: true, source: 'template' };
const off = { on: false, source: 'template' };
const pass = (paper = on, samsung = off) =>
  ({
    id: 'p1',
    orgId: 'o1',
    channels: { mobile: on, apple: on, google: on, samsung, nfc: off, paper },
  }) as unknown as PassDetailDto;
const rolling = (interval: number) => ({ scan: { rolling: { interval } } });
const prints = {
  '/api/v1/passes/p1/prints': () =>
    json({
      prints: [
        {
          id: 'r1',
          passId: 'p1',
          generation: 1,
          status: 'active',
          passVersion: 1,
          stale: false,
          createdAt: 1,
          voidedAt: null,
          voidCause: null,
          claimedAt: null,
        },
      ],
      size: 'cr80',
    }),
};

describe('walletCadence (D10)', () => {
  it('gives Google whole-step leeway and Apple its 30 min floor with 3 periods', () => {
    expect(cadenceLine(walletCadence('google', 60))).toBe('every 1 min · works up to 3 min');
    expect(cadenceLine(walletCadence('google', 300))).toBe('every 5 min · works up to 10 min');
    expect(cadenceLine(walletCadence('google', 600))).toBe('every 10 min · works up to 20 min');
    expect(cadenceLine(walletCadence('google', 1800))).toBe('every 30 min · works up to 1 h');
    expect(cadenceLine(walletCadence('apple', 300))).toBe('every 30 min · works up to 90 min');
    expect(walletCadence('samsung', 60)).toEqual(walletCadence('apple', 60));
    expect(spanLabel(7200)).toBe('2 h');
  });
});

describe('Code card', () => {
  it('stays away for a pass that does not roll, and asks for nothing', () => {
    const { container, fetchMock } = renderTags(
      <CodeCard pass={pass()} manifest={{ scan: {} }} />,
      prints,
    );
    expect(container.querySelector('h2')).toBeNull();
    expect(calls(fetchMock, 'GET', '/prints')).toHaveLength(0);
  });

  it('shows the QuadCode of a static pass in two groups', async () => {
    const { container } = renderTags(
      <CodeCard pass={{ ...pass(), quadCode: 'H6K3 4V5J' }} manifest={{ scan: {} }} />,
      prints,
    );
    await waitFor(() =>
      expect([...container.querySelectorAll('.wl-quad-group')].map((g) => g.textContent)).toEqual([
        'H6K3',
        '4V5J',
      ]),
    );
  });

  it('states the cadence per wallet and that the print stays static', async () => {
    renderTags(<CodeCard pass={pass()} manifest={rolling(300)} />, prints);
    await screen.findByRole('heading', { name: 'Code' });
    expect(screen.getByText('every 5 min · works up to 10 min')).toBeInTheDocument();
    expect(screen.getByText('every 30 min · works up to 90 min')).toBeInTheDocument();
    expect(screen.queryByText('Samsung')).toBeNull();
    expect(screen.getAllByRole('img', { name: 'LiveCode' })).toHaveLength(2);
    await waitFor(() => expect(screen.getByText('PassPrint')).toBeInTheDocument());
    const print = screen.getByText('PassPrint').parentElement;
    if (!print) throw new Error('no print row');
    expect(within(print).getByTestId('cred-printed')).toHaveTextContent('Printed');
    expect(within(print).getByTestId('cred-static')).toHaveTextContent('Static');
  });

  it('shows no wallet rows when the channels are unknown', async () => {
    renderTags(
      <CodeCard
        pass={{ id: 'p1', orgId: 'o1' } as unknown as PassDetailDto}
        manifest={rolling(60)}
      />,
      prints,
    );
    await screen.findByRole('heading', { name: 'Code' });
    expect(screen.queryByRole('img', { name: 'LiveCode' })).toBeNull();
  });

  it('lists Samsung when it is on and leaves the print out without an active print', async () => {
    renderTags(<CodeCard pass={pass(off, on)} manifest={rolling(60)} />, {
      '/api/v1/passes/p1/prints': () => json({ prints: [] }),
    });
    expect(await screen.findByText('Samsung')).toBeInTheDocument();
    expect(screen.getByText('every 1 min · works up to 3 min')).toBeInTheDocument();
    expect(screen.getAllByRole('img', { name: 'LiveCode' })).toHaveLength(3);
    expect(screen.queryByTestId('cred-printed')).toBeNull();
  });
});
