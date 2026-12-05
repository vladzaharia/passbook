import { describe, expect, it } from 'vitest';
import { evalBlockText, textProblem } from './scope.ts';

describe('block scope', () => {
  it('reads the guarded role values', () => {
    const c = {
      roles: { holder: 'Ada', venue: 'Hall', seat: '12', type: 'VIP', title: 'Show' },
      brand: 'B',
    };
    expect(evalBlockText('{{holder.name}} at {{event.venue}}', c)).toBe('Ada at Hall');
    expect(evalBlockText('{{pass.seat}} {{pass.type}} {{event.title}}', c)).toBe('12 VIP Show');
  });
  it('is empty when nothing supplies the value', () => {
    expect(evalBlockText('{{holder.name}}', { roles: {}, brand: 'B' })).toBe('');
  });
  it('refuses a computed field key, so the save-time key check sees every key', () => {
    expect(textProblem('{{fields[x]}}')).toBe('fields takes a plain key.');
    expect(textProblem('{{fields.x}}')).toBeNull();
    expect(textProblem('{{fields.a.b}}')).toBe('fields takes a plain key.');
    expect(evalBlockText('{{fields[x]}}', { roles: {}, fields: { a: 'v' }, brand: 'B' })).toBe('');
  });
});

describe('block dates', () => {
  const at = (iso: string) => Date.parse(iso);
  const zones = ['America/Los_Angeles', 'America/New_York', 'Pacific/Auckland', 'UTC'];
  it.each(zones)('prints a calendar validUntil as the same day in %s', (zone) => {
    const c = {
      roles: {},
      brand: 'B',
      zone,
      times: { validUntil: at('2026-12-31T00:00:00Z') },
      dateOnly: ['validUntil'],
    };
    expect(evalBlockText('{{pass.validUntil|date}}', c)).toBe('Dec 31, 2026');
  });
  it.each(zones)('prints a date-only event start as the same day in %s', (zone) => {
    const c = {
      roles: {},
      brand: 'B',
      zone,
      times: { start: at('2026-12-31T00:00:00Z') },
      dateOnly: ['start'],
    };
    expect(evalBlockText('{{event.start|date}}', c)).toBe('Dec 31, 2026');
  });
  it('an event start at midnight UTC without the flag is an instant: the evening before in Pacific', () => {
    const c = {
      roles: {},
      brand: 'B',
      zone: 'America/Los_Angeles',
      times: { start: at('2026-12-31T00:00:00Z') },
    };
    expect(evalBlockText('{{event.start|date}}', c)).toBe('Dec 30, 2026');
  });
  it.each(zones)('prints an event start instant in the org zone %s', (zone) => {
    const c = { roles: {}, brand: 'B', zone, times: { start: at('2026-12-31T03:30:00Z') } };
    const day = { 'America/Los_Angeles': 'Dec 30', 'America/New_York': 'Dec 30' } as Record<
      string,
      string
    >;
    expect(evalBlockText('{{event.start|date}}', c)).toBe(`${day[zone] ?? 'Dec 31'}, 2026`);
  });
  it('keeps a validUntil with a time of day an instant', () => {
    const c = {
      roles: {},
      brand: 'B',
      zone: 'America/Los_Angeles',
      times: { validUntil: at('2026-12-31T03:00:00Z') },
    };
    expect(evalBlockText('{{pass.validUntil|date}}', c)).toBe('Dec 30, 2026');
  });
});
