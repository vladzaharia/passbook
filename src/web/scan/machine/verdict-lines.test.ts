import { describe, expect, it } from 'vitest';
import { ScanReasonSchema } from '../../../shared/contracts/scan.ts';
import { LOCAL_REASON_COPY } from '../../../shared/copy/scan-local.ts';
import { accessInfo, occupancyInfo } from './access-fixtures.test-support.ts';
import { FIXTURE_NOW, fixtureCounts, fixtureOutcome } from './fixture-data.test-support.ts';
import type { ScanOutcome } from './types.ts';
import { lineValues, verdictLine } from './verdict-lines.ts';

const CLIENT = Object.keys(LOCAL_REASON_COPY) as (keyof typeof LOCAL_REASON_COPY)[];
const REASONS = [...ScanReasonSchema.options, ...CLIENT] as ScanOutcome['reason'][];
const NOW = FIXTURE_NOW + 3 * 60_000;
const EVENT = { name: 'Summer Gala', startsAt: Date.UTC(2026, 10, 14, 18, 0) };
const VALUE = {
  input: 'balance',
  label: 'Balance',
  before: 4,
  after: 4,
  goal: null,
  format: 'currency' as const,
  currency: 'USD',
  need: 9,
};
const PREVIOUS = {
  scanId: '01900000-0000-7000-8000-0000000000c1',
  at: FIXTURE_NOW - 120_000,
  scannerName: 'Door 2',
  staffName: null,
  actionLabel: 'Add stamp',
  override: false,
};

/** One scan of each shape the server can send: bare, full, and sparse. */
const FIXTURES: Record<string, Partial<ScanOutcome>> = {
  bare: {},
  rich: {
    value: VALUE,
    previous: PREVIOUS,
    event: EVENT,
    access: accessInfo({
      nextOpenAt: FIXTURE_NOW + 3_600_000,
      closesAt: FIXTURE_NOW + 1_800_000,
      visits: { used: 3, limit: 3 },
    }),
    occupancy: occupancyInfo(),
    cooldownRemainingMs: 180_000,
    flags: ['Photo check'],
    retryAfterMs: 20_000,
  },
  sparse: {
    template: null,
    at: null,
    action: null,
    value: null,
    previous: null,
    event: null,
    access: null,
    occupancy: null,
    cooldownRemainingMs: null,
    flags: [],
  },
  stamp: { action: { id: 'add_stamp', label: 'Add stamp', kind: 'add' }, previous: PREVIOUS },
  checkIn: {
    action: { id: 'check_in', label: 'Check in', kind: 'check_in' },
    previous: PREVIOUS,
    event: EVENT,
  },
};

describe('every verdict line is filled from the outcome', () => {
  for (const [name, over] of Object.entries(FIXTURES))
    it.each(REASONS)(`leaves no { for %s on the ${name} fixture`, (reason) => {
      const kind =
        reason && /^(network|timeout|server|rate_limited)/.test(reason) ? 'system' : 'heads_up';
      const line = verdictLine(fixtureOutcome(kind, reason, over), NOW);
      expect(line, String(reason)).not.toBeNull();
      expect(line?.headline).not.toMatch(/[{}]/);
      expect(line?.sub).not.toMatch(/[{}]/);
      expect(line?.headline.trim().length).toBeGreaterThan(0);
      expect(line?.sub.trim().length).toBeGreaterThan(0);
    });

  it('has no line for an ok outcome', () => {
    expect(verdictLine(fixtureOutcome('ok'), NOW)).toBeNull();
  });
});

describe('what the lines say', () => {
  const line = (reason: ScanOutcome['reason'], over: Partial<ScanOutcome> = {}) =>
    verdictLine(fixtureOutcome('heads_up', reason, over), NOW);

  it('names the event and its weekday, never "this event"', () => {
    const wrong = line('wrong_event', { event: EVENT });
    expect(wrong?.sub).toBe('This scanner is for Summer Gala, Sat.');
    expect(line('wrong_event', { event: null })?.sub).toBe(
      'This scanner is for a different event.',
    );
    expect(line('capacity_full', { event: EVENT, occupancy: null })?.headline).toBe(
      'Summer Gala full',
    );
    expect(line('ended', { event: EVENT })?.headline).toBe('Summer Gala ended');
  });

  it.each([
    [0, 0],
    [2, 2],
    [null, 3],
  ] as const)(
    'uses event occupancy (%s) before total arrivals when the result has no place',
    (inside, shown) => {
      const counts = fixtureCounts({ event: { arrived: 3, inside, expected: 8, capacity: 4 } });
      expect(line('capacity_full', { event: EVENT, occupancy: null, counts })?.sub).toBe(
        `${shown} of 4 in.`,
      );
    },
  );

  it('fills no_balance from the value, with currency', () => {
    const l = line('no_balance', { value: VALUE });
    expect(l?.headline).toBe('Not enough balance');
    expect(l?.sub).toBe('$4.00 left. Needs $9.00.');
  });

  it('fills a count value without currency', () => {
    const l = line('no_balance', { value: { ...VALUE, format: 'number', before: 2, need: 5 } });
    expect(l?.sub).toBe('2 left. Needs 5.');
  });

  it('names the action and the wait on a cooldown, not a check-in', () => {
    const l = line('cooldown', {
      action: { id: 'add_stamp', label: 'Add stamp', kind: 'add' },
      cooldownRemainingMs: 3 * 60_000,
    });
    expect(l?.headline).toBe('Just done');
    expect(l?.sub).toMatch(/^Add stamp at .+\. Next in 3 min\.$/);
  });

  it('says who and when on already_done, and tells staff to check ID', () => {
    const l = line('already_done', { previous: PREVIOUS });
    expect(l?.sub).toBe('5 min ago at Door 2. Check ID.');
    expect(l?.headline).toBe('Already done');
    expect(
      line('already_done', {
        previous: PREVIOUS,
        action: { id: 'c', label: 'Check in', kind: 'check_in' },
      })?.headline,
    ).toBe('Already in');
  });

  it('says the input and its value on a changed card', () => {
    const l = line('stale', {
      value: { ...VALUE, label: 'Tier', format: 'text', before: 'Gold', after: 'Gold' },
    });
    expect(l).toEqual({ headline: 'Tier changed', sub: 'Now Gold. Check it and set again.' });
  });

  it('counts visits used', () => {
    const l = line('guest_visits_used', {
      access: accessInfo({ visits: { used: 2, limit: 3 } }),
    });
    expect(l?.sub).toBe('Used 2 of 3.');
  });

  it('dates a sub without the year or the time, unless it is another year', () => {
    const at = Date.UTC(2026, 10, 16, 15, 34);
    expect(line('voided', { at })?.sub).toBe('Voided Nov 16. Ask for a new pass.');
    expect(line('voided', { at: Date.UTC(2025, 10, 16, 15, 34) })?.sub).toBe(
      'Voided Nov 16, 2025. Ask for a new pass.',
    );
    expect(line('expired', { at })?.sub).toBe('Ended Nov 16.');
  });

  it('never sends staff to a name lookup the dock already offers', () => {
    expect(line('not_found')?.sub).toBe("This code isn't a pass here.");
    for (const reason of REASONS)
      expect(line(reason)?.sub ?? '', String(reason)).not.toMatch(/look it up/i);
  });

  it('says when and where on a glance card, without the instruction the note carries', () => {
    const o = fixtureOutcome('heads_up', 'already_done', { previous: PREVIOUS });
    expect(verdictLine(o, NOW, { short: true })?.sub).toBe('5 min ago · Door 2');
    expect(verdictLine(o, NOW)?.sub).toBe('5 min ago at Door 2. Check ID.');
  });

  it('keeps Ask for a new pass for voided, removed and replaced only', () => {
    for (const reason of REASONS) {
      const sub = line(reason)?.sub ?? '';
      if (/Ask for a new pass/.test(sub))
        expect(['voided', 'removed'], String(reason)).toContain(reason);
    }
  });

  it('tells staff what to do next on every refusal', () => {
    const next = /(Ask|Use|Hold|Try|Scan|Check|Redeem|Keep|Change|Tap|Pick)/;
    for (const reason of [
      'test_pass',
      'live_pass',
      'not_accepted',
      'removed',
      'voided',
      'managed_elsewhere',
      'limit_reached',
      'zone_not_included',
      'guest_expired',
      'suspended',
      'card_full',
      'network',
    ] as const)
      expect(verdictLine(fixtureOutcome('refused', reason), NOW)?.sub, reason).toMatch(next);
  });

  it('never hard-codes check-in words for a stamp action', () => {
    const stamp = FIXTURES.stamp as Partial<ScanOutcome>;
    for (const reason of REASONS) {
      const l = verdictLine(fixtureOutcome('heads_up', reason, stamp), NOW);
      expect(`${l?.headline} ${l?.sub}`, String(reason)).not.toMatch(
        /this event|checked in|check-in|check them in/i,
      );
    }
  });

  it('keeps values the access and occupancy lines already fill', () => {
    const v = lineValues(
      fixtureOutcome('heads_up', 'capacity_full', { occupancy: occupancyInfo() }),
      NOW,
    );
    expect(v).toMatchObject({ zone: 'Gym', in: 42, capacity: 60 });
  });

  it('takes the day and the time of Not open yet from the same instant', () => {
    // The event opens Saturday; this pass is valid from Sunday 10:00.
    const sunday = Date.UTC(2026, 10, 15, 10, 0);
    const l = line('not_yet_valid', { at: sunday, event: EVENT });
    expect(l?.sub).toMatch(/^Opens Sun /);
  });

  it('does not read 0 in when a zone count is unknown', () => {
    const l = line('capacity_full', { occupancy: occupancyInfo({ inNow: null }), event: null });
    expect(l?.sub).toBe('At capacity.');
  });

  it('names the channel a channel_off refusal carries', () => {
    expect(line('channel_off', { channel: 'apple' })).toEqual({
      headline: 'Apple Wallet turned off',
      sub: 'Use another copy or check ID.',
    });
    expect(line('channel_off', { channel: 'nfc' })?.headline).toBe('Linked NFC turned off');
    expect(line('channel_off', { channel: 'paper' })?.headline).toBe('Printed copy turned off');
  });

  it('reads a typed number heads-up as Check ID', () => {
    expect(line('check_required', { flags: ['Typed number'] })).toEqual({
      headline: 'Typed number',
      sub: 'Check ID.',
    });
  });
});
