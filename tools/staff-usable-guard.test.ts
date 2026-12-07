import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '../src/worker');

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return walk(p);
    return e.name.endsWith('.ts') && !e.name.includes('.test.') && !e.name.includes('fixtures')
      ? [p]
      : [];
  });
}

/** Top-level declarations of a file: name and text. A declaration starts at a column-0 export, function or const. */
function blocks(text: string): { name: string; text: string }[] {
  const lines = text.split('\n');
  const out: { name: string; text: string }[] = [];
  let cur: { name: string; text: string[] } | null = null;
  for (const line of lines) {
    const m = /^(?:export\s+)?(?:async\s+)?(?:function\*?|const|let|class)\s+([A-Za-z0-9_$]+)/.exec(
      line,
    );
    if (m?.[1]) {
      if (cur) out.push({ name: cur.name, text: cur.text.join('\n') });
      cur = { name: m[1], text: [line] };
    } else cur?.text.push(line);
  }
  if (cur) out.push({ name: cur.name, text: cur.text.join('\n') });
  return out;
}

const files = walk(root).map((f) => ({ rel: relative(root, f), text: readFileSync(f, 'utf8') }));
const GUARD = /staffUsable(Sql|As)\(/;
// Any way of writing a practice filter by hand.
const PRACTICE = /\bpractice\s*(=|<>|!=|<|>|IS\b)\s*[01]|\bNOT\s+practice\b/i;

// Counts, seats and Console lists: they grant no authority, so their own practice filter is not a guard.
const PRACTICE_ALLOWED: Record<string, string> = {
  'modules/scan/staff-usable.ts': 'the guard itself',
  'modules/scan/repo-staff.ts::staffSlot': 'a seat count',
  'modules/scan/repo-staff-accounts.ts::*': 'Console staff list',
  'modules/scan/repo-training.ts::*': 'Console training list',
  'modules/scan/repo-setup-intent.ts::*': 'Console setup list',
  'modules/idp/invitations/repo-provision-staff.ts::*': 'a seat count',
  'modules/orgs/repo-usage.ts::*': 'a seat count',
  'modules/billing/repo-plan-change.ts::*': 'a seat count',
  'modules/rehearsal/repo.ts::passCreator': 'comment text only, no SQL predicate',
  'modules/rehearsal/service.ts::markPractice': 'string text only, no SQL predicate',
  'modules/scan/repo-practice-staff.ts::*':
    'practice staff admin: owner lookups and the idle sweep, grant no authority',
  'modules/scan/repo-practice-sam.ts::practiceManagerRow':
    'finds the practice manager row, not authority',
  'modules/scan/repo-practice-sam.ts::isPracticeStaff':
    'classifies a row as practice, grants nothing',
};

// Reads of the staff table on an authority path that carry no guard of their own, one entry per declaration.
const UNGUARDED_ALLOWED: Record<string, string> = {
  'modules/scan/repo-staff.ts::getStaffAdmin': 'admin read: Console only',
  'modules/scan/repo-staff.ts::staffSlot': 'a seat count',
  'modules/scan/repo-staff.ts::adminStaffStatement': 'admin read by id: Console only',
  'modules/scan/repo-staff.ts::fullRosterStatement':
    'full roster for the Console and PIN uniqueness',
  'modules/scan/repo-staff.ts::readStaffFlags': 'camera and identify flags for the Console',
  'modules/scan/repo-staff.ts::getStaffBase': 'base fields for Console admin',
  'modules/scan/repo-override.ts::receiptOf': 'receipt read by override id, display',
  'modules/scan/repo-approvals.ts::approvalsOfOwner': 'an owner own approvals list, display',
  'modules/scan/repo-scan-checks.ts::holderPart': 'staff name join for display',
  'modules/scan/repo-scan-checks.ts::presenceHolderPart': 'staff name join for display',
  'modules/scan/repo-staff-join.ts::linkedSessionRows':
    'user_id is never set on a practice row (0577 trigger)',
};

const allowed = (table: Record<string, string>, rel: string, name: string) =>
  `${rel}::${name}` in table || `${rel}::*` in table || rel in table;

describe('no authority path keeps its own practice filter', () => {
  it('has no hand-written practice predicate outside the allowlist, anywhere in the Worker', () => {
    const bad: string[] = [];
    for (const f of files)
      for (const b of blocks(f.text))
        if (PRACTICE.test(b.text) && !allowed(PRACTICE_ALLOWED, f.rel, b.name))
          bad.push(`${f.rel}::${b.name}`);
    expect(bad).toEqual([]);
  });

  it('has a reason for every allowlist entry', () => {
    for (const [k, v] of Object.entries({ ...PRACTICE_ALLOWED, ...UNGUARDED_ALLOWED }))
      expect(v.length, k).toBeGreaterThan(5);
  });
});

// The files whose staff reads decide who may act; each declaration that reads the staff table must carry the guard.
const AUTHORITY_FILES = [
  'modules/scan/repo-staff.ts',
  'modules/scan/repo-session.ts',
  'modules/scan/repo-counts.ts',
  'modules/scan/repo-pin-only.ts',
  'modules/scan/repo-guard.ts',
  'modules/scan/repo-guard-hit.ts',
  'modules/scan/repo-override.ts',
  'modules/scan/repo-override-grant.ts',
  'modules/scan/repo-approvers.ts',
  'modules/scan/repo-approvals.ts',
  'modules/scan/repo-badge-reads.ts',
  'modules/scan/repo-help.ts',
  'modules/scan/repo-help-reach.ts',
  'modules/scan/repo-push.ts',
  'modules/scan/repo-redeem-grant.ts',
  'modules/scan/repo-scan-checks.ts',
  'modules/scan/repo-staff-join.ts',
  'modules/me/repo-access.ts',
  'platform/authority-staff-link.ts',
];
const STAFF_READ = /\b(?:FROM|JOIN)\s+scan_staff\b(?!_)/i;

describe('every staff read on an authority path carries the guard', () => {
  for (const rel of AUTHORITY_FILES) {
    it(rel, () => {
      const f = files.find((x) => x.rel === rel);
      expect(f, rel).toBeDefined();
      const bare = blocks(f?.text ?? '')
        .filter((b) => STAFF_READ.test(b.text) && !GUARD.test(b.text))
        .map((b) => b.name)
        .filter((n) => !allowed(UNGUARDED_ALLOWED, rel, n));
      expect(bare).toEqual([]);
    });
  }

  it('counts the guard per read, not per file', () => {
    // A declaration with two staff reads needs two guards.
    const short: string[] = [];
    for (const rel of AUTHORITY_FILES) {
      const f = files.find((x) => x.rel === rel);
      for (const b of blocks(f?.text ?? '')) {
        if (allowed(UNGUARDED_ALLOWED, rel, b.name)) continue;
        const reads = b.text.match(new RegExp(STAFF_READ, 'gi'))?.length ?? 0;
        const guards = b.text.match(new RegExp(GUARD, 'g'))?.length ?? 0;
        if (reads > guards) short.push(`${rel}::${b.name} reads ${reads}, guards ${guards}`);
      }
    }
    expect(short).toEqual([]);
  });
});
