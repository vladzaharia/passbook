import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { clock } from './coming-ring.tsx';
import { GoingCard, RequestCard } from './request-card.tsx';

const NOW = 1_800_000_000_000;
const now = () => NOW;

function card(needs?: 'high') {
  const fns = { onApprove: vi.fn(), onDecline: vi.fn(), onPin: vi.fn(), onGo: vi.fn() };
  render(
    <RequestCard
      name="Leo Tran"
      device="Front door"
      action="3 guest entries"
      until={NOW + 104_000}
      needs={needs}
      now={now}
      {...fns}
    />,
  );
  return fns;
}

describe('RequestCard', () => {
  it('asks "Approve {summary}?" with Approve and Deny and the time left', () => {
    const fns = card();
    const el = screen.getByTestId('scan-request-card');
    expect(el).toHaveTextContent('Approve 3 guest entries?');
    expect(screen.getByRole('timer')).toHaveTextContent('1:44');
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(fns.onApprove).toHaveBeenCalledOnce();
  });

  it('below the level it needs, offers Enter PIN and Go to device', () => {
    const fns = card('high');
    expect(screen.getByTestId('scan-request-card')).toHaveTextContent('Needs High');
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    fireEvent.click(screen.getByTestId('scan-request-pin'));
    fireEvent.click(screen.getByRole('button', { name: 'Go to device' }));
    expect(fns.onPin).toHaveBeenCalledOnce();
    expect(fns.onGo).toHaveBeenCalledOnce();
  });
});

describe('GoingCard', () => {
  it('names the device, who waits and the 5:00', () => {
    render(<GoingCard device="Front door" name="Leo Tran" until={NOW + 300_000} now={now} />);
    const el = screen.getByTestId('scan-going-card');
    expect(el).toHaveTextContent('Go to Front door');
    expect(el).toHaveTextContent('Leo Tran is waiting');
    expect(screen.getByRole('timer')).toHaveTextContent('5:00');
  });
});

describe('clock', () => {
  it('formats m:ss', () => {
    expect(clock(65)).toBe('1:05');
    expect(clock(0)).toBe('0:00');
  });
});
