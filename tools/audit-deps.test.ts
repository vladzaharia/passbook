import { describe, expect, it } from 'vitest';
import { ALLOWED, evaluate } from './audit-deps.ts';

const advisory = (id: string, severity: string) =>
  JSON.stringify({
    vulnerabilities: {
      pkg: {
        via: [{ name: 'pkg', severity, url: `https://github.com/advisories/${id}` }, 'other'],
      },
      other: { via: ['pkg'] },
    },
  });

describe('audit-deps', () => {
  it('passes an allowlisted advisory and reports it', () => {
    expect(evaluate(advisory(ALLOWED[0]?.id ?? '', 'high'))).toEqual({
      blocked: [],
      allowed: [`${ALLOWED[0]?.id} (pkg)`],
    });
  });
  it('fails a new high or critical advisory', () => {
    expect(evaluate(advisory('GHSA-aaaa-bbbb-cccc', 'high')).blocked).toHaveLength(1);
    expect(evaluate(advisory('GHSA-aaaa-bbbb-cccc', 'critical')).blocked).toHaveLength(1);
  });
  it('ignores moderate advisories', () => {
    expect(evaluate(advisory('GHSA-aaaa-bbbb-cccc', 'moderate')).blocked).toEqual([]);
  });
  it('fails closed on output that is not an audit report', () => {
    expect(() => evaluate('')).toThrow();
    expect(() => evaluate('{"error":{"code":"ENOAUDIT"}}')).toThrow();
  });
  it('lists each allowed entry with its reason and date', () => {
    for (const a of ALLOWED)
      expect(a).toMatchObject({
        id: expect.any(String),
        why: expect.any(String),
        added: expect.any(String),
      });
  });
});
