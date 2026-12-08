import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import '../lib/test-utils.tsx';
import type { ScanSession } from '../../shared/contracts/scan-session.ts';
import { loopCard } from './loop-card.tsx';
import { fixtureInput, fixtureOutcome, fixtureState } from './machine/fixtures.test-support.ts';
import type { ScanOutcome } from './machine/types.ts';

const session = { scanner: { name: 'Front door' } } as unknown as ScanSession;

function card(result: ScanOutcome, since: number) {
  const state = fixtureState({
    loop: {
      s: 'verdict',
      input: fixtureInput(),
      card: null,
      outcome: result,
      since,
      closeAt: null,
      settleAt: null,
      openFrom: since,
      next: null,
    },
    card: { phase: 'up', id: result.requestId ?? 'x', kind: 'result' },
  });
  return loopCard({
    m: { state, dispatch: vi.fn(), now: since } as never,
    session,
    api: {} as never,
    runtime: {} as never,
    tagCard: null,
    result,
    handheld: true,
    desk: undefined as never,
    approvedBy: undefined as never,
    leave: vi.fn(),
    setPass: vi.fn(),
  });
}

describe('loopCard staff errors', () => {
  it.each([
    ['system', 'network'],
    ['system', 'timeout'],
    ['system', 'server'],
    ['system', 'rate_limited'],
    ['refused', 'forbidden'],
  ] as const)('%s / %s is the error card, announced once', async (kind, reason) => {
    render(<div data-testid="dock">{card(fixtureOutcome(kind, reason), 1)}</div>);
    expect(await screen.findAllByRole('alert')).toHaveLength(1);
    expect(screen.queryByTestId('scan-result')).toBeNull();
  });

  it('keeps unconfirmed answers as verdicts', () => {
    render(<div>{card(fixtureOutcome('system', 'saved_offline'), 1)}</div>);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('the next result replaces the error card in the same slot', async () => {
    const { rerender } = render(
      <div data-testid="dock">{card(fixtureOutcome('system', 'server'), 1)}</div>,
    );
    expect(await screen.findAllByRole('alert')).toHaveLength(1);
    rerender(<div data-testid="dock">{card(fixtureOutcome('refused', 'expired'), 2)}</div>);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByTestId('scan-result')).toBeInTheDocument();
    expect(screen.getByTestId('dock').children).toHaveLength(1);
  });
});
