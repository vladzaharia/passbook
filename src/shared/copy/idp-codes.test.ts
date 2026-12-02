import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SETUP_ITEMS } from '../contracts/idp-setup.ts';
import { IDP_BUCKETS, IDP_HEALTH_CODES, IDP_SETUP_REASONS } from '../idp-codes.ts';
import { IDP_COPY } from './idp.ts';
import { BUDGET_LABEL, ISSUE_COPY, issueText } from './idp-platform.ts';
import { SETUP_LABEL, SETUP_REASON, setupReasonText } from './idp-setup.ts';

const binding = (file: string) => readFileSync(`workers/polaris-binding/src/${file}`, 'utf8');

describe('Polaris ID copy', () => {
  it('words every health code', () => {
    for (const code of IDP_HEALTH_CODES) expect(ISSUE_COPY[code], code).toBeTruthy();
  });
  it('words every setup reason', () => {
    for (const code of IDP_SETUP_REASONS) expect(setupReasonText(code), code).toMatch(/\.$/);
    for (const code of IDP_SETUP_REASONS)
      if (code !== 'unverified_users') expect(SETUP_REASON[code]).toBeTruthy();
  });
  it('labels every setup item and budget bucket', () => {
    for (const k of SETUP_ITEMS) expect(SETUP_LABEL[k], k).toBeTruthy();
    for (const b of IDP_BUCKETS) expect(BUDGET_LABEL[b], b).toBeTruthy();
  });
  it('labels every role', () => {
    for (const r of ['platform_admin', 'users', 'console', 'developer', 'personal', 'support'])
      expect((IDP_COPY.role as Record<string, string>)[r], r).toBeTruthy();
  });
  it('names a role by label and never the old product name', () => {
    expect(issueText('role_unplaced', 'platform_admin')).toBe(
      'Platform admin group is not linked.',
    );
    for (const t of [...Object.values(ISSUE_COPY), ...Object.values(SETUP_REASON)])
      expect(t).not.toMatch(/pocket|_/i);
  });
  it('mirrors the binding', () => {
    const buckets = [...binding('types.ts').matchAll(/^ {2}'(\w+)',$/gm)].map((m) => m[1]);
    expect(buckets).toEqual(expect.arrayContaining([...IDP_BUCKETS]));
    expect(IDP_BUCKETS.length).toBe(buckets.filter((b) => IDP_BUCKETS.includes(b as never)).length);
    const src = ['policy.ts', 'setup-config.ts', 'setup-client.ts', 'setup-scim.ts']
      .map(binding)
      .join('\n');
    const seen = [...src.matchAll(/(?:stop|IdpError)\(\s*'[A-Z_]+',\s*'([a-z_]+)'/g)].map(
      (m) => m[1] as string,
    );
    for (const code of seen)
      expect([...IDP_SETUP_REASONS, ...IDP_HEALTH_CODES] as string[], code).toContain(code);
  });
});
