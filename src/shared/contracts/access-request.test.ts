import { describe, expect, it } from 'vitest';
import { AccessRequestSchema } from './access-request.ts';

const base = {
  turnstileToken: 't',
  name: 'Ada',
  email: 'ada@example.com',
  org: 'Acme',
  purpose: 'Memberships',
  size: 'unsure',
};

describe('AccessRequestSchema', () => {
  it('defaults the optional fields', () => {
    const v = AccessRequestSchema.parse(base);
    expect(v).toMatchObject({
      role: null,
      orgUrl: null,
      plan: 'unsure',
      timeZone: 'America/Los_Angeles',
      message: '',
    });
  });

  it('normalizes the website and keeps a valid zone and plan', () => {
    const v = AccessRequestSchema.parse({
      ...base,
      orgUrl: 'Example.com/club',
      plan: 'business',
      timeZone: 'Europe/Berlin',
    });
    expect(v).toMatchObject({
      orgUrl: 'https://example.com/club',
      plan: 'business',
      timeZone: 'Europe/Berlin',
    });
  });

  it('degrades a bad plan or zone and refuses a bad size or website', () => {
    expect(AccessRequestSchema.parse({ ...base, plan: 'nope', timeZone: 'x' })).toMatchObject({
      plan: 'unsure',
      timeZone: 'America/Los_Angeles',
    });
    expect(AccessRequestSchema.safeParse({ ...base, size: 'huge' }).success).toBe(false);
    expect(AccessRequestSchema.safeParse({ ...base, orgUrl: 'localhost' }).success).toBe(false);
  });
});
