import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { axe } from 'vitest-axe';
import { HOLDER_COPY } from '@/shared/copy/holder.ts';
import { EndedCard } from './ended-card.tsx';

const signin = { action: '/p/t/sign-in', state: null } as const;

const card = (over: Partial<Parameters<typeof EndedCard>[0]> = {}) =>
  render(<EndedCard state="voided" orgName="Gym" {...over} />);

describe('EndedCard', () => {
  it.each([
    ['voided', 'Pass voided'],
    ['expired', 'Pass expired'],
    ['removed', 'Pass removed'],
  ] as const)('%s: the shared title and one line asking the org', async (state, title) => {
    const { container } = card({ state, signin });
    const note = screen.getByRole('status');
    expect(note).toHaveTextContent(title);
    expect(note).toHaveTextContent('Ask Gym for a new pass.');
    expect(note).not.toHaveTextContent('Nov');
    expect((await axe(container)).violations).toEqual([]);
  });

  it('the portal: Go to My passes, one button', () => {
    const { container } = card({ myPassesHref: '/passes', signin });
    const links = container.querySelectorAll('a, button');
    expect(links).toHaveLength(1);
    expect(screen.getByRole('link', { name: HOLDER_COPY.goToMyPasses })).toHaveAttribute(
      'href',
      '/passes',
    );
  });

  it('/p: Email me my passes posts to sign-in, one button', () => {
    const { container } = card({ signin });
    expect(container.querySelectorAll('a, button')).toHaveLength(1);
    const button = screen.getByRole('button', { name: HOLDER_COPY.emailMyPasses });
    expect(button.closest('form')).toHaveAttribute('method', 'post');
    expect(button.closest('form')).toHaveAttribute('action', '/p/t/sign-in');
  });

  it('Contact {org} beside the way on when the org has a contact', () => {
    card({ myPassesHref: '/passes', support: { email: 'a@gym.test', url: 'https://gym.test' } });
    expect(screen.getByRole('link', { name: 'Contact Gym' })).toHaveAttribute(
      'href',
      'mailto:a@gym.test',
    );
    expect(screen.getByRole('link', { name: HOLDER_COPY.goToMyPasses })).toBeVisible();
  });

  it('no contact, or only the platform fallback: no Contact link', () => {
    card({ support: { email: 'p@passbook.test', url: null, platform: true } });
    expect(screen.queryByRole('link', { name: /Contact/ })).toBeNull();
  });

  it('removed: the org note stays', () => {
    card({ state: 'removed', message: 'Season ended.', signin });
    expect(screen.getByRole('status')).toHaveTextContent('Season ended.');
  });

  it('no way on: only the line', () => {
    card();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it.each([
    ['sent', HOLDER_COPY.sendAgainSent],
    ['wait', HOLDER_COPY.sendAgainWait],
  ] as const)('answers ?signin=%s in place of the button', (state, line) => {
    card({ signin: { ...signin, state } });
    expect(screen.getByRole('status')).toHaveTextContent(line);
    expect(screen.queryByRole('button')).toBeNull();
  });
});
