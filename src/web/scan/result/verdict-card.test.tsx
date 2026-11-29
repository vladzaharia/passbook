import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import '../../lib/test-utils.tsx';
import {
  SCAN_HEADS_UP_REASONS,
  SCAN_REFUSED_REASONS,
} from '../../../shared/contracts/scan-reasons.ts';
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

describe('the verdict card, every reason', () => {
  const ids = (o: ReturnType<typeof fixtureOutcome>) => {
    const { unmount } = render(<VerdictCard outcome={o} onVerdictAction={vi.fn()} />);
    const found = screen
      .queryAllByTestId(/^scan-verdict-(letIn|askManager|turnAway|dismiss|tryAgain)$/)
      .map((b) => b.dataset.testid?.replace('scan-verdict-', ''));
    const kind = screen.getByTestId('scan-verdict').dataset.kind;
    const heading = screen.getByRole('heading').textContent ?? '';
    unmount();
    return { found, kind, heading };
  };
  it.each(SCAN_HEADS_UP_REASONS)(
    'held %s is amber, never Checked in, and acts from the flags',
    (reason) => {
      const plain = ids(fixtureOutcome('heads_up', reason, { overridable: false }));
      expect(plain.kind).toBe('heads_up');
      expect(plain.heading).not.toBe('');
      expect(plain.heading).not.toMatch(/checked in/i);
      expect(plain.found).toEqual(
        reason === 'needs_approval' ? ['turnAway', 'askManager'] : ['turnAway'],
      );
      if (reason !== 'needs_approval') {
        expect(ids(fixtureOutcome('heads_up', reason, { overridable: true })).found).toEqual([
          'turnAway',
          'letIn',
        ]);
      }
    },
  );
  it.each(SCAN_REFUSED_REASONS)('refused %s stays red; Let in only when overridable', (reason) => {
    const plain = ids(fixtureOutcome('refused', reason, { overridable: false }));
    expect(plain.kind).toBe('refused');
    expect(plain.heading).not.toBe('');
    expect(plain.found).toEqual(['dismiss']);
    const over = ids(fixtureOutcome('refused', reason, { overridable: true }));
    expect(over.kind).toBe('refused');
    expect(over.found).toEqual(['dismiss', 'letIn']);
  });
  it('offers Try again on system only, nothing on ok, and no buttons without a handler', () => {
    expect(ids(fixtureOutcome('system', 'server')).found).toEqual(['tryAgain']);
    expect(ids(fixtureOutcome('ok')).found).toEqual([]);
    render(<VerdictCard outcome={fixtureOutcome('refused', 'expired')} />);
    expect(screen.queryByTestId('scan-verdict-dismiss')).toBeNull();
  });
  it('says Checking… while the verdict is out, and is assertive only for held and refused', () => {
    const { rerender } = render(<VerdictCard outcome={fixtureOutcome('ok')} checking />);
    expect(screen.getByRole('heading')).toHaveTextContent('Checking…');
    rerender(<VerdictCard outcome={fixtureOutcome('refused', 'expired')} />);
    expect(screen.getByTestId('scan-result').dataset.live).toBe('assertive');
    rerender(<VerdictCard outcome={fixtureOutcome('system', 'server')} />);
    expect(screen.getByTestId('scan-result').dataset.live).toBe('polite');
  });
  it('fires the chosen action', () => {
    const onVerdictAction = vi.fn();
    render(
      <VerdictCard
        outcome={fixtureOutcome('refused', 'expired', { overridable: true })}
        onVerdictAction={onVerdictAction}
      />,
    );
    screen.getByTestId('scan-verdict-letIn').click();
    expect(onVerdictAction).toHaveBeenCalledWith('letIn');
  });
});
