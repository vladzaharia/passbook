import { describe, expect, it } from 'vitest';
import type { TemplateSummaryDto } from '@/shared/contracts/templates.ts';
import { type Entry, entriesOf, matches } from './gallery-model.ts';

const bp = (slug: string, name: string, group: string, extra: object = {}) =>
  ({
    id: `baked:starter-${slug}`,
    name,
    group,
    aliases: [],
    ...extra,
  }) as unknown as TemplateSummaryDto;

describe('entriesOf', () => {
  it('orders every group most common first, not by name', () => {
    const items = [
      bp('permit', 'A permit', 'prove-collect'),
      bp('pickup', 'Z pickup', 'prove-collect'),
      bp('pack', 'A pack', 'save-spend'),
      bp('coupon', 'Z coupon', 'save-spend'),
      bp('id-card', 'A id', 'membership-id'),
      bp('generic', 'Z membership', 'membership-id'),
      bp('booking', 'A booking', 'get-in'),
      bp('transit-ticket', 'B transit', 'get-in'),
      bp('timed-ticket', 'C timed', 'get-in'),
      bp('event-ticket', 'Z event', 'get-in'),
    ];
    const slugs = (g: string) =>
      entriesOf(items)
        .filter((e) => e.group === g)
        .map((e) => e.id.replace(/^.*starter-/, ''));
    expect(slugs('get-in')).toEqual(['event-ticket', 'timed-ticket', 'transit-ticket', 'booking']);
    expect(slugs('save-spend')).toEqual(['coupon', 'pack']);
    expect(slugs('membership-id')).toEqual(['generic', 'id-card']);
    expect(slugs('prove-collect')).toEqual(['pickup', 'permit']);
  });

  it('puts the entry passes right after the access card', () => {
    const items = ['guest-pass', 'day-pass', 'monthly-pass', 'timed-ticket', 'access-card'].map(
      (s) => bp(s, s, 'get-in'),
    );
    expect(entriesOf(items).map((e) => e.id.replace(/^.*starter-/, ''))).toEqual([
      'access-card',
      'monthly-pass',
      'day-pass',
      'guest-pass',
      'timed-ticket',
    ]);
  });

  it('groups blueprints by family id into one tile, titled by the family', () => {
    const f = (variant: string) => ({ family: { id: 'access', label: 'Access' }, variant });
    const items = [
      bp('guest-pass', 'Guest pass', 'get-in', f('Guest')),
      bp('staff-badge', 'Staff badge', 'get-in', f('Staff')),
      bp('access-card', 'Access card', 'get-in', f('Member')),
      bp('event-ticket', 'Event ticket', 'get-in'),
    ];
    const entries = entriesOf(items);
    expect(entries.map((e) => e.title)).toEqual(['Event ticket', 'Access']);
    expect(entries[1]?.id).toBe('baked:starter-access-card');
    expect(entries[1]?.variants.map((v) => v.label)).toEqual(['Member', 'Guest', 'Staff']);
    expect(entries[0]?.variants).toHaveLength(1);
    expect(matches(entries[1] as Entry, 'access staff')).toBe(true);
  });

  it('does not join a name that merely looks like a family without the API saying so', () => {
    const items = [
      bp('access-card', 'Access card', 'get-in'),
      bp('staff-badge', 'Staff', 'get-in'),
    ];
    expect(entriesOf(items)).toHaveLength(2);
  });
});
