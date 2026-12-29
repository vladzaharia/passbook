import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import '../../lib/test-utils.tsx';
import {
  SCAN_HEADS_UP_REASONS,
  SCAN_REFUSED_REASONS,
} from '../../../shared/contracts/scan-reasons.ts';
import type { ScanApi } from '../api/scan-api.ts';
import { full, grant, heldIn, heldOut } from '../machine/access-fixtures.test-support.ts';
import { fixtureCard, fixtureDisplay, fixtureOutcome } from '../machine/fixtures.test-support.ts';
import { VerdictCard } from './verdict-card.tsx';

describe('a refused counter', () => {
  const value = (counter: boolean) => ({
    input: 'uses',
    label: 'Uses',
    before: 0,
    after: 0,
    goal: 10,
    format: 'number' as const,
    ...(counter ? { counter } : {}),
  });
  it.each([
    ['no_balance', 'None left'],
    ['card_full', 'Already full'],
  ] as const)('reads %s in the counter wording', (reason, headline) => {
    render(<VerdictCard outcome={fixtureOutcome('refused', reason, { value: value(true) })} />);
    expect(screen.getByRole('heading')).toHaveTextContent(headline);
  });
  it('keeps the balance and stamp wording for other inputs', () => {
    render(
      <VerdictCard outcome={fixtureOutcome('refused', 'card_full', { value: value(false) })} />,
    );
    expect(screen.getByRole('heading')).toHaveTextContent('Card is full');
  });
});

describe('the scanner result interface', () => {
  it('keeps member details but hides individual actions during party admission', () => {
    const outcome = fixtureOutcome('ready', null, { display: fixtureDisplay('ready') });
    const api = {} as ScanApi;
    const { rerender } = render(
      <VerdictCard outcome={outcome} density="glance" addPhoto={api} partyReady />,
    );
    expect(screen.getByRole('heading', { name: 'Party admission' })).toBeVisible();
    expect(screen.getByText('Anna Popescu')).toBeVisible();
    expect(screen.queryByTestId('scan-action-add_stamp')).toBeNull();
    expect(screen.queryByTestId('scan-add-photo')).toBeNull();

    rerender(<VerdictCard outcome={outcome} density="glance" addPhoto={api} />);
    expect(screen.getByRole('heading', { name: 'Choose an action' })).toBeVisible();
    expect(screen.getByTestId('scan-action-add_stamp')).toBeVisible();
    expect(screen.getByTestId('scan-add-photo')).toBeVisible();
  });
  it('uses the outcome display and keeps meta under the identity', () => {
    const outcome = fixtureOutcome('ok', null, {
      card: fixtureCard(),
      display: fixtureDisplay('ok'),
    });
    render(<VerdictCard outcome={outcome} />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/Checked in|Add stamp/);
    expect(screen.getByTestId('scan-verdict')).toHaveTextContent('Anna Popescu');
    expect(screen.getByText('Gold member').closest('.scan-identity')).not.toBeNull();
    expect(screen.getByTestId('scan-verdict')).toHaveTextContent('Add stamp');
    expect(screen.getByRole('button', { name: 'View pass' })).toBeVisible();
  });
  it('suppresses panels, chips, art and private meta on a refused outcome', () => {
    const display = fixtureDisplay('ok');
    const outcome = fixtureOutcome('refused', 'voided', {
      card: fixtureCard(),
      display,
      flags: ['Private flag'],
    });
    render(<VerdictCard outcome={outcome} />);
    expect(screen.getByRole('heading')).toHaveTextContent('Voided');
    expect(screen.queryByText('Coffee card', { selector: '.sd-panel-title' })).toBeNull();
    expect(screen.queryByText('VIP')).toBeNull();
    expect(screen.queryByText('Gold member')).toBeNull();
    expect(screen.queryByText('Private flag')).toBeNull();
    expect(screen.queryByRole('button', { name: 'View pass' })).toBeNull();
  });
  it('never falls back to the ready card display', () => {
    render(
      <VerdictCard outcome={fixtureOutcome('ok', null, { card: fixtureCard(), display: null })} />,
    );
    expect(screen.queryByText('Gold member')).toBeNull();
    expect(screen.queryByText('VIP')).toBeNull();
  });
  it('opens the full pass through the identity row', () => {
    const onPass = vi.fn();
    const card = fixtureCard();
    const outcome = fixtureOutcome('ok', null, { card });
    render(<VerdictCard outcome={outcome} onPass={onPass} />);
    screen.getByRole('button', { name: 'View pass' }).click();
    expect(onPass).toHaveBeenCalledWith(card, outcome);
  });
  it('fills a stamp cooldown from the outcome, with no check-in words', () => {
    render(
      <VerdictCard
        outcome={fixtureOutcome('heads_up', 'cooldown', {
          action: { id: 'add_stamp', label: 'Add stamp', kind: 'add' },
          cooldownRemainingMs: 3 * 60_000,
        })}
      />,
    );
    const band = screen.getByTestId('scan-verdict');
    expect(band).toHaveTextContent('Just done');
    expect(band).toHaveTextContent(/Add stamp at .+\. Next in 3 min\./);
    expect(band).not.toHaveTextContent(/check-in|Checked in|\{/);
  });
  it('names the event on a wrong-event refusal', () => {
    render(
      <VerdictCard
        outcome={fixtureOutcome('refused', 'wrong_event', {
          event: { name: 'Summer Gala', startsAt: Date.UTC(2026, 10, 14, 18, 0) },
        })}
      />,
    );
    expect(screen.getByTestId('scan-verdict')).toHaveTextContent(
      'This scanner is for Summer Gala, Sat.',
    );
  });
  it('has no axe violations on a refusal and a heads-up', async () => {
    const { container, rerender } = render(
      <VerdictCard outcome={fixtureOutcome('refused', 'not_found', { display: null })} />,
    );
    expect((await axe(container)).violations).toEqual([]);
    rerender(<VerdictCard outcome={fixtureOutcome('heads_up', 'capacity_full')} />);
    expect((await axe(container)).violations).toEqual([]);
  });
});

describe('a hold changes nothing', () => {
  it.each([
    ['full', full],
    ['held in', heldIn],
    ['held out', heldOut],
  ] as const)('%s shows no stamp gain or grant note', (_name, make) => {
    const display = fixtureDisplay('heads_up');
    render(<VerdictCard outcome={make({ display })} />);
    expect(screen.queryByText('Coffee card', { selector: '.sd-panel-title' })).toBeNull();
    expect(document.querySelector('.sd-progress')).toBeNull();
    expect(screen.queryByText('Check ID.')).toBeNull();
  });
  it('says the holder once when the band already names them', () => {
    const display = fixtureDisplay('ok');
    render(<VerdictCard outcome={grant({ display })} />);
    expect(screen.getAllByText(display.identity.holder as string)).toHaveLength(1);
  });
});

describe('a refusal changes nothing', () => {
  it('shows no stamp gain, panel or staff note', () => {
    const display = fixtureDisplay('heads_up');
    render(
      <VerdictCard
        outcome={fixtureOutcome('refused', 'voided', { card: fixtureCard(), display })}
      />,
    );
    expect(document.querySelector('.sd-progress')).toBeNull();
    expect(screen.queryByText('Coffee card', { selector: '.sd-panel-title' })).toBeNull();
    expect(screen.queryByText('Check ID.')).toBeNull();
  });
});

const CHECK_IN = { id: 'check_in', label: 'Check in', kind: 'check_in' } as const;
const SYSTEM_REASONS = [
  'network',
  'timeout',
  'unconfirmed',
  'still_unconfirmed',
  'server',
  'rate_limited',
  'forbidden',
] as const;

describe('the verdict card, every reason', () => {
  const read = (o: ReturnType<typeof fixtureOutcome>) => {
    const { unmount } = render(<VerdictCard outcome={o} />);
    const band = screen.getByTestId('scan-verdict');
    const out = {
      kind: band.dataset.kind,
      text: band.textContent ?? '',
      heading: screen.getByRole('heading').textContent ?? '',
      buttons: screen.queryAllByRole('button').map((b) => b.textContent),
    };
    unmount();
    return out;
  };
  it.each(SCAN_HEADS_UP_REASONS)('held %s is amber and never says checked in', (reason) => {
    for (const overridable of [false, true]) {
      const r = read(fixtureOutcome('heads_up', reason, { overridable, action: CHECK_IN }));
      expect(r.kind).toBe('heads_up');
      expect(r.heading).not.toBe('');
      expect(r.text).not.toMatch(/checked in/i);
    }
  });
  it('already_done on a check-in reads Already in', () => {
    const r = read(fixtureOutcome('heads_up', 'already_done', { action: CHECK_IN }));
    expect(r.heading).toBe('Already in');
  });
  it('needs_approval, overridable or not, is amber with no Let in on the card', () => {
    for (const overridable of [false, true]) {
      const r = read(fixtureOutcome('heads_up', 'needs_approval', { overridable }));
      expect(r.kind).toBe('heads_up');
      expect(r.buttons).not.toContain('Let in');
    }
  });
  it.each(SCAN_REFUSED_REASONS)('refused %s stays red', (reason) => {
    for (const overridable of [false, true]) {
      const r = read(fixtureOutcome('refused', reason, { overridable }));
      expect(r.kind).toBe('refused');
      expect(r.heading).not.toBe('');
    }
  });
  it.each(SYSTEM_REASONS)('system %s is slate with a headline', (reason) => {
    const r = read(fixtureOutcome('system', reason));
    expect(r.kind).toBe('system');
    expect(r.heading).not.toBe('');
  });
  it('renders none of the dock verbs: the dock owns them', () => {
    const verbs = /^(Let in|Turn away|Dismiss|Try again|Ask a manager|Done)$/;
    for (const o of [
      fixtureOutcome('heads_up', 'cooldown', { overridable: true, action: CHECK_IN }),
      fixtureOutcome('refused', 'expired', { overridable: true }),
      fixtureOutcome('system', 'server'),
    ])
      expect(read(o).buttons.filter((b) => verbs.test(b ?? ''))).toEqual([]);
  });
  it('keeps one Manager PIN button for needs_approval, with no Ask a manager beside it', () => {
    const desk = {
      picker: null,
      onAmount: vi.fn(),
      onValue: vi.fn(),
      onConfirm: vi.fn(),
      onCancel: vi.fn(),
      managers: [{ id: 'm1', name: 'Mia' }],
      approvals: 'managers' as const,
      onApprove: vi.fn(),
    };
    render(
      <VerdictCard
        outcome={fixtureOutcome('heads_up', 'needs_approval', { approvals: true })}
        desk={desk}
      />,
    );
    expect(screen.getAllByTestId('scan-manager-pin')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Ask a manager' })).toBeNull();
  });
});

describe('the rising card', () => {
  it('has the verdict word and the holder name in the first render, with no timer', () => {
    vi.useFakeTimers();
    try {
      const outcome = fixtureOutcome('ok', null, {
        card: fixtureCard(),
        display: fixtureDisplay('ok'),
      });
      render(<VerdictCard outcome={outcome} phase="rising" />);
      expect(screen.getByTestId('scan-result')).toHaveAttribute('data-phase', 'rising');
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/Checked in|Add stamp/);
      expect(screen.getByTestId('scan-verdict')).toHaveTextContent('Anna Popescu');
    } finally {
      vi.useRealTimers();
    }
  });
});
