import { describe, expect, it } from 'vitest';
import { errorCardCopy } from '../copy/error-card.ts';
import { ERROR_ROWS, ERROR_SLUGS, resolve } from './slugs.ts';

describe('resolve', () => {
  it('finds a row by slug, status, alias, network failure and server range', () => {
    expect(resolve('not-found').slug).toBe('not-found');
    expect(resolve(404).slug).toBe('not-found');
    expect(resolve(412).slug).toBe('conflict');
    expect(resolve(524).slug).toBe('gateway-timeout');
    expect(resolve(0).slug).toBe('offline');
    expect(resolve(599).slug).toBe('our-fault');
    expect(resolve(418).slug).toBe('unknown');
  });

  it('has one row per slug', () => {
    expect(ERROR_ROWS.map((r) => r.slug)).toEqual([...ERROR_SLUGS]);
  });
});

describe('errorCardCopy', () => {
  it('has every audience for every slug', () => {
    for (const slug of ERROR_SLUGS) {
      for (const audience of ['console', 'holder', 'staff', 'developer'] as const) {
        const copy = errorCardCopy(slug, audience);
        expect(copy.title, `${slug} ${audience}`).not.toBe('');
        expect(copy.sentence, `${slug} ${audience}`).not.toBe('');
      }
    }
  });

  it('sends a holder to My passes and a developer to the reference and log', () => {
    expect(errorCardCopy('gone', 'console').primary?.label).toBe('Go to Overview');
    expect(errorCardCopy('not-found', 'holder').primary?.label).toBe('Go to My passes');
    expect(errorCardCopy('our-fault', 'developer').primary?.id).toBe('docs');
    expect(errorCardCopy('our-fault', 'developer').secondary?.id).toBe('request-log');
  });

  it('keeps reload and sign in for a developer on a client-only page', () => {
    expect(errorCardCopy('stale-app', 'developer').primary?.id).toBe('reload');
    expect(errorCardCopy('session-expired', 'developer').primary?.id).toBe('sign-in');
  });
});
