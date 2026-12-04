import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SCAN_BADGE_COPY as COPY } from '../../../shared/copy/scan-badges.ts';
import { OverrideTrays, SummaryBlock } from './override-trays.tsx';
import type { BadgeOverride } from './use-badge-override.ts';

const SUMMARY = {
  action: '3 guest entries',
  amount: 3,
  max: 5,
  reason: 'Over the daily limit',
  holder: 'Anna P.',
  device: 'Front door',
};

function o(view: BadgeOverride['view'], extra: Partial<BadgeOverride> = {}): BadgeOverride {
  return {
    view,
    step: view === 'pin' ? 'pin' : 'listening',
    summary: SUMMARY,
    until: Date.now() + 120_000,
    ms: 120_000,
    line: null,
    shake: 0,
    armed: true,
    approvedAt: null,
    open: vi.fn(),
    close: vi.fn(),
    submitPin: vi.fn(),
    done: vi.fn(),
    ...extra,
  };
}

describe('SummaryBlock', () => {
  it('asks "Approve {summary}?" over the server rows', () => {
    render(<SummaryBlock summary={SUMMARY} />);
    const block = screen.getByTestId('scan-override-summary');
    expect(block).toHaveTextContent('Approve 3 guest entries?');
    expect(block).toHaveTextContent('3 of 5');
    expect(block).toHaveTextContent('Over the daily limit');
    expect(block).toHaveTextContent('Front door');
  });

  it('leaves out rows the server did not send', () => {
    render(<SummaryBlock summary={{ ...SUMMARY, amount: null, reason: null, holder: null }} />);
    expect(screen.getAllByRole('term')).toHaveLength(1);
  });
});

describe('OverrideTrays', () => {
  it('listening keeps the summary on screen', () => {
    render(<OverrideTrays o={o('listen')} />);
    expect(screen.getByTestId('scan-override-listen')).toHaveTextContent(COPY.showBadge);
    expect(screen.getByTestId('scan-override-summary')).toBeInTheDocument();
  });

  it('the PIN step is a secret input with the summary above', () => {
    render(<OverrideTrays o={o('pin')} />);
    const tray = screen.getByTestId('scan-override-pin');
    expect(tray.querySelector('[data-secret-input]')).not.toBeNull();
    expect(tray).toHaveTextContent('Approve 3 guest entries?');
  });

  it('approved shows the receipt and Done ends the hold', () => {
    const done = vi.fn();
    render(<OverrideTrays o={o('approved', { approvedAt: Date.now(), done })} timeZone="UTC" />);
    expect(screen.getByRole('status')).toHaveTextContent(COPY.approved);
    expect(screen.getByTestId('scan-override-approved')).toHaveTextContent('Front door');
    screen.getByTestId('scan-override-done').click();
    expect(done).toHaveBeenCalled();
  });

  it('idle and refused render no tray', () => {
    const { container } = render(<OverrideTrays o={o('refused')} />);
    expect(container).toBeEmptyDOMElement();
  });
});
