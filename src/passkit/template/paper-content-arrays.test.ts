import { describe, expect, it } from 'vitest';
import { arrayRoles } from './paper-content-arrays.ts';

const LA = 'America/Los_Angeles';
const none = () => undefined;
const days = (c: Parameters<typeof arrayRoles>[0], orgZone?: string) =>
  arrayRoles(c, none, orgZone).days;

describe('sessions and stops', () => {
  it('split the pass field on lines and semicolons, trimmed and capped', () => {
    const field = (k?: string) => (k === 'sessions' ? 'Talk A; Talk B\n\n Talk C ' : undefined);
    expect(arrayRoles({}, field).sessions).toEqual(['Talk A', 'Talk B', 'Talk C']);
    expect(arrayRoles({}, field).stops).toBeUndefined();
    const many = () => Array.from({ length: 60 }, (_, i) => `s${i}`).join(';');
    expect(arrayRoles({}, many).stops).toHaveLength(40);
  });
});

describe('days', () => {
  it('reads a Z instant in the named zone, not as the UTC day', () => {
    const out = days({
      start: '2027-04-13T03:00:00Z',
      end: '2027-04-14T20:00:00Z',
      zone: LA,
      zoneNamed: true,
    });
    expect(out?.map((d) => d.date)).toEqual(['2027-04-12', '2027-04-13', '2027-04-14']);
  });

  it('falls back to the org zone, then to the default zone, for a Z instant', () => {
    const c = { start: '2027-04-13T03:00:00Z', end: '2027-04-14T20:00:00Z' };
    expect(days(c, LA)?.[0]?.date).toBe('2027-04-12');
    expect(days(c)?.[0]?.date).toBe('2027-04-12');
    expect(days(c, 'Pacific/Auckland')?.[0]?.date).toBe('2027-04-13');
  });

  it('keeps the offset a time carries when no zone is named', () => {
    const out = days({ start: '2027-04-12T23:30:00-07:00', end: '2027-04-13T08:00:00-07:00' });
    expect(out?.map((d) => d.date)).toEqual(['2027-04-12', '2027-04-13']);
  });

  it('an event at midnight UTC is an instant: the evening before in a US zone', () => {
    const out = days({ start: '2027-04-13T00:00:00Z', end: '2027-04-14T20:00:00Z' }, LA);
    expect(out?.map((d) => d.date)).toEqual(['2027-04-12', '2027-04-13', '2027-04-14']);
  });

  it('a plain date is that calendar day in every zone', () => {
    const out = days({ validFrom: '2027-04-13', validUntil: '2027-04-15' }, LA);
    expect(out?.map((d) => d.date)).toEqual(['2027-04-13', '2027-04-14', '2027-04-15']);
  });

  it('gives up at a span of 31 days or more', () => {
    const at = (iso: string) => ({ start: '2027-04-01T12:00:00-07:00', end: iso });
    expect(days(at('2027-05-02T12:00:00-07:00'))).toBeUndefined();
    expect(days(at('2027-05-01T12:00:00-07:00'))).toHaveLength(31);
  });

  it('a validity ending at local midnight ends on that local day', () => {
    const out = days({
      start: '2027-04-12T10:00:00-07:00',
      validFrom: '2027-04-13T00:00:00-07:00',
      validUntil: '2027-04-14T00:00:00-07:00',
    });
    expect(out).toEqual([
      { date: '2027-04-12', valid: false },
      { date: '2027-04-13', valid: true },
      { date: '2027-04-14', valid: true },
    ]);
  });

  it('a validity ending late local night on a Z clock stays on the local day', () => {
    const out = days(
      {
        start: '2027-04-12T10:00:00-07:00',
        validUntil: '2027-04-14T06:59:00Z',
        zone: LA,
        zoneNamed: true,
      },
      LA,
    );
    expect(out?.at(-1)).toEqual({ date: '2027-04-13', valid: true });
  });
});

describe('mrz', () => {
  const mrz = (c: Parameters<typeof arrayRoles>[0]) => arrayRoles(c, none, LA).mrz;

  it('reads the dates in the zone and checks the digits', () => {
    const out = mrz({
      holder: 'Ada Lovelace',
      validFrom: '2027-04-13T03:00:00Z',
      validUntil: '2027-04-15T06:00:00Z',
    });
    expect(out?.[0]).toBe('P<PBKLOVELACE<<ADA'.padEnd(44, '<'));
    expect(out?.[1]).toBe('27041282704140'.padEnd(44, '<'));
  });

  it('an unnamed zone keeps the time offset', () => {
    const out = mrz({ holder: 'Ada Lovelace', validFrom: '2027-04-12T23:30:00-07:00' });
    expect(out?.[1]?.slice(0, 7)).toBe('2704128');
  });

  it('drops accents without breaking the name, and survives a non-Latin one', () => {
    expect(mrz({ holder: 'José Müller' })?.[0]).toBe('P<PBKMULLER<<JOSE'.padEnd(44, '<'));
    const cyrillic = mrz({ holder: 'Анна Иванова' });
    for (const line of cyrillic ?? []) expect(line).toMatch(/^[A-Z0-9<]{44}$/);
  });

  it('has nothing without a name', () => {
    expect(mrz({})).toBeUndefined();
  });
});
