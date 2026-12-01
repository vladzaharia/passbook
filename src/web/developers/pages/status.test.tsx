import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { PublicStatus } from '../../../shared/contracts/status.ts';
import { StatusBody } from './status.tsx';

const T = Date.UTC(2026, 10, 30, 22, 53);
const upd = (
  id: string,
  status: PublicStatus['incidents'][number]['status'],
  at: number,
  body: string,
  editedAt: number | null = null,
) => ({
  id,
  status,
  impact: 'degraded' as const,
  body,
  postedAt: at,
  editedAt,
});

const status: PublicStatus = {
  overall: 'degraded',
  checkedAt: T + 3_600_000,
  components: [{ id: 'apple_push', label: 'Apple push', state: 'degraded' }],
  incidents: [
    {
      id: 'open1',
      title: 'Passes refresh late',
      note: 'Queue drained.',
      component: 'apple_push',
      impact: 'degraded',
      status: 'monitoring',
      startedAt: T,
      updatedAt: T + 1_200_000,
      resolvedAt: null,
      titleEditedAt: null,
      updates: [
        upd('u2', 'monitoring', T + 1_200_000, 'Queue drained.'),
        upd('u1', 'investigating', T, 'Apple is slow to accept updates.', T + 60_000),
      ],
    },
    {
      id: 'done1',
      title: 'Email delays',
      note: 'Resolved.',
      component: null,
      impact: 'notice',
      status: 'resolved',
      startedAt: T - 86_400_000,
      updatedAt: T - 80_000_000,
      resolvedAt: T - 80_000_000,
      titleEditedAt: null,
      updates: [
        upd('r2', 'resolved', T - 80_000_000, 'Resolved.'),
        upd('r1', 'investigating', T - 86_400_000, 'Mail is slow.'),
      ],
    },
  ],
};

describe('the status timeline', () => {
  // The stamps read "today" from the clock.
  vi.useFakeTimers({ toFake: ['Date'], now: T + 3_600_000 });
  const html = renderToStaticMarkup(<StatusBody status={status} />);
  vi.useRealTimers();

  it('lists updates in the order given, with the zone named and edits marked', () => {
    expect(html.indexOf('Queue drained.')).toBeLessThan(html.indexOf('Apple is slow'));
    expect(html).toContain('PST');
    expect(html).toContain('Edited');
    expect(html).toContain('Apple push');
  });

  it('collapses a resolved incident and keeps an open one expanded', () => {
    expect(html.match(/<details/g)).toHaveLength(1);
    expect(html).not.toMatch(/<details[^>]*open/);
    const details = html.slice(html.indexOf('<details'));
    expect(details).toContain('Email delays');
    expect(details).toContain('Show updates');
    expect(html.slice(0, html.indexOf('<details'))).toContain('Passes refresh late');
  });

  it('needs no script and shows no control', () => {
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<button');
  });

  it('matches its markup', () => {
    expect(html).toMatchSnapshot();
  });
});
