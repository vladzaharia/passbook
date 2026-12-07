import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('no authority path keeps its own practice filter', () => {
  const dir = resolve(import.meta.dirname, '../src/worker/modules/scan');
  const files = readdirSync(dir).filter(
    (f) => f.endsWith('.ts') && !f.includes('.test.') && !f.includes('fixtures'),
  );
  // Counts, seats and Console lists (never a grant of authority). Everything else goes through staff-usable.ts.
  const ALLOWED: Record<string, string> = {
    'staff-usable.ts': 'the guard itself',
    'repo-staff.ts': 'staffSlot: a seat count',
    'repo-staff-accounts.ts': 'Console staff list',
    'repo-training.ts': 'Console training list',
    'repo-setup-intent.ts': 'Console setup list',
  };
  it('has no practice = 0 outside the allowlist', () => {
    const bad = files.filter(
      (f) => !(f in ALLOWED) && /practice\s*=\s*0/.test(readFileSync(join(dir, f), 'utf8')),
    );
    expect(bad).toEqual([]);
  });
  it('keeps the guard in every authority read', () => {
    for (const f of [
      'repo-staff.ts',
      'repo-session.ts',
      'repo-counts.ts',
      'repo-pin-only.ts',
      'repo-guard.ts',
      'repo-guard-hit.ts',
      'repo-override.ts',
      'repo-override-grant.ts',
      'repo-approvers.ts',
      'repo-approvals.ts',
      'repo-badge-reads.ts',
      'repo-help.ts',
      'repo-help-reach.ts',
      'repo-push.ts',
      'repo-redeem-grant.ts',
      'repo-scan-checks.ts',
    ])
      expect(readFileSync(join(dir, f), 'utf8'), f).toMatch(/staffUsable(Sql|As)\(/);
  });
});
