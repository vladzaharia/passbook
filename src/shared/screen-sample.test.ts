import { describe, expect, it } from 'vitest';
import { SCREEN_SAMPLE } from './screen-sample.ts';

const strings = (v: unknown): string[] =>
  typeof v === 'string'
    ? [v]
    : typeof v === 'object' && v !== null
      ? Object.values(v).flatMap(strings)
      : [];

describe('SCREEN_SAMPLE', () => {
  it('is Priya checking in and paying $12, LiveCode verified', () => {
    expect(SCREEN_SAMPLE.holder.firstName).toBe('Priya');
    expect(SCREEN_SAMPLE.outcome).toBe('ok');
    expect(SCREEN_SAMPLE.direction).toBe('in');
    expect(SCREEN_SAMPLE.paid).toEqual({ cents: 1200, currency: 'USD', text: '$12' });
    expect(SCREEN_SAMPLE.liveCode).toBe('verified');
  });

  it('holds no real-looking data: no ids, emails, phone numbers or last name', () => {
    const text = strings(SCREEN_SAMPLE);
    for (const s of text) {
      expect(s).not.toMatch(/@/);
      expect(s).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}/i);
      expect(s).not.toMatch(/\d{5,}/);
      expect(s).not.toMatch(/https?:/);
    }
    expect(Object.keys(SCREEN_SAMPLE.holder)).toEqual(['firstName', 'initial']);
    expect(JSON.stringify(SCREEN_SAMPLE)).not.toMatch(/"(id|orgId|passId|templateId|email)"/);
  });

  it('is fixed and frozen', () => {
    expect(SCREEN_SAMPLE.at).toBe(Date.UTC(2026, 0, 1, 18));
    expect(Object.isFrozen(SCREEN_SAMPLE)).toBe(true);
    expect(Object.isFrozen(SCREEN_SAMPLE.paid)).toBe(true);
  });
});
