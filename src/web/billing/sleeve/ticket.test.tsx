import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PLAN_ICONS } from '@/generated/plan-icons.ts';
import { PLAN_SLEEVE_COPY } from '@/shared/copy/plan-sleeve.ts';
import { PunchMeter } from './punch-meter.tsx';
import { Sleeve } from './sleeve.tsx';
import { Stamp } from './stamp.tsx';
import { Ticket } from './ticket.tsx';
import { TicketStub } from './ticket-stub.tsx';

const full = (
  <Ticket
    plan="standard"
    title="Season Pass"
    price={{ amount: '$149', per: 'a month' }}
    stamp="paid"
    stub={<TicketStub rows={[{ label: 'Since', value: 'Jan 3, 2026' }]} />}
  >
    <PunchMeter label="Emails" value={5} limit={10} />
  </Ticket>
);

describe('Ticket', () => {
  it('shows the plan icon and takes the accent from the generated variable', () => {
    const { container } = render(full);
    const el = container.querySelector<HTMLElement>('article');
    expect(el?.dataset.plan).toBe('standard');
    expect(el?.style.getPropertyValue('--sl-a')).toBe(
      'var(--plan-accent-standard, var(--pk-accent))',
    );
    expect(container.querySelector('[data-plan-icon="standard"]')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Season Pass' })).toBeTruthy();
    expect(screen.getByText('$149')).toBeTruthy();
  });

  it('is named by its title and holds no interactive element', () => {
    const { container } = render(full);
    expect(screen.getByRole('article', { name: 'Season Pass' })).toBeTruthy();
    expect(container.querySelector('button, a, input')).toBeNull();
  });

  it('prints the stamp word from the copy', () => {
    render(full);
    expect(screen.getByText(PLAN_SLEEVE_COPY.stamp.paid)).toBeTruthy();
  });

  it('keeps stamp words to 12 characters', () => {
    for (const word of Object.values(PLAN_SLEEVE_COPY.stamp)) {
      expect(word.length).toBeLessThanOrEqual(12);
    }
  });

  it('knows an accent for every plan icon', () => {
    for (const id of Object.keys(PLAN_ICONS)) {
      const { container, unmount } = render(<Ticket plan={id} title={id} />);
      expect(container.querySelector(`[data-plan-icon="${id}"]`)).toBeTruthy();
      unmount();
    }
  });

  it('keeps the same structure while loading', () => {
    const shape = (el: Element) =>
      [
        ...el.querySelectorAll(
          '.sl-face, .sl-body, .sl-top, .sl-meters, .sl-stubcol, .sl-stamp-slot',
        ),
      ]
        .map((n) => n.className)
        .join('|');
    const loaded = render(full).container.querySelector('article');
    const loadedShape = shape(loaded as Element);
    const { container } = render(
      <Ticket
        plan="standard"
        title="Season Pass"
        price={{ amount: '$149' }}
        stub={<TicketStub rows={[]} />}
        loading
      />,
    );
    const el = container.querySelector('article');
    expect(el?.getAttribute('aria-busy')).toBe('true');
    expect(shape(el as Element)).toBe(loadedShape);
    expect(el?.querySelectorAll('.sl-row-skel')).toHaveLength(3);
    expect(el?.querySelector('.sl-stub-skel')).toBeTruthy();
    expect(el?.querySelector('button')).toBeNull();
  });
});

describe('Stamp', () => {
  it('plays only after the state changes', () => {
    const { container, rerender } = render(<Stamp state="paid" />);
    expect(container.querySelector('.is-changed')).toBeNull();
    rerender(<Stamp state="atLimit" />);
    expect(container.querySelector('.is-changed')).toBeTruthy();
    expect(screen.getByText('At limit')).toBeTruthy();
  });
});

describe('Sleeve', () => {
  it('is a labelled section; one column without pockets', () => {
    const { container, rerender } = render(
      <>
        <h2 id="plan-h">Plan</h2>
        <Sleeve labelledBy="plan-h" ticket={full} />
      </>,
    );
    expect(screen.getByRole('region', { name: 'Plan' })).toBeTruthy();
    expect(container.querySelector('.sl-pockets')).toBeNull();
    rerender(
      <>
        <h2 id="plan-h">Plan</h2>
        <Sleeve labelledBy="plan-h" ticket={full} pockets={<p>Pocket</p>} />
      </>,
    );
    expect(container.querySelector('.sl-pockets')).toBeTruthy();
  });
});
