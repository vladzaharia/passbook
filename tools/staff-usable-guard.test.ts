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
  'modules/scan/staff-usable.ts::staffUsableSql': 'the guard itself',
  'modules/scan/staff-usable.ts::staffUsableAs': 'the guard itself',
  'modules/scan/staff-usable.ts::staffRosterSql': 'roster display: own practice row only',
  'modules/scan/repo-staff.ts::staffSlot': 'a seat count',
  'modules/billing/repo-plan-change.ts::OBJECTS': 'a seat count',
  'modules/idp/invitations/repo-provision-staff.ts::STAFF_SLOT': 'a seat count',
  'modules/idp/invitations/repo-provision-staff.ts::liveStaffCount': 'a seat count',
  'modules/orgs/repo-usage.ts::orgUsage': 'a seat count',
  'modules/scan/repo-setup-intent.ts::activeStaff': 'Console setup list',
  'modules/scan/repo-staff-accounts.ts::listStaffAccounts': 'Console staff list',
  'modules/scan/repo-training.ts::trainingStaffPage': 'Console training list',
  'modules/rehearsal/repo.ts::passCreator': 'comment text only, no SQL predicate',
  'modules/rehearsal/service.ts::markPractice': 'string text only, no SQL predicate',
  'modules/scan/repo-practice-staff.ts::practiceOwnerOf': 'owner lookup for practice admin',
  'modules/scan/repo-practice-staff.ts::ownPracticeStaffId': 'owner lookup for practice admin',
  'modules/scan/repo-practice-staff.ts::idlePracticeStaff': 'idle sweep, deletes only',
  'modules/scan/repo-practice-sam.ts::practiceManagerRow':
    'finds the practice manager row, not authority',
  'modules/scan/repo-practice-sam.ts::isPracticeStaff':
    'classifies a row as practice, grants nothing',
};

// Reads of the staff table on an authority path that carry no guard of their own, one entry per declaration.
const UNGUARDED_ALLOWED: Record<string, string> = {
  'modules/scan/repo-practice-staff.ts::practiceOwnerOf': 'owner lookup for practice admin',
  'modules/scan/repo-practice-staff.ts::ownPracticeStaffId': 'owner lookup for practice admin',
  'modules/scan/repo-practice-staff.ts::idlePracticeStaff': 'idle sweep, deletes only',
  'modules/scan/repo-staff.ts::getStaffAdmin': 'admin read: Console only',
  'modules/scan/repo-staff.ts::staffSlot': 'a seat count',
  'modules/scan/repo-staff.ts::adminStaffStatement': 'admin read by id: Console only',
  'modules/scan/repo-staff.ts::fullRosterStatement':
    'full roster for the Console and PIN uniqueness',
  'modules/scan/repo-staff-base.ts::readStaffFlags': 'camera and identify flags for the Console',
  'modules/scan/repo-staff-base.ts::getStaffBase': 'base fields for Console admin',
  'modules/scan/repo-badge-approval.ts::liveWhere':
    "epoch fence on the challenge's own staff_id; narrows only; staff chosen at challenge creation (guarded)",
  'modules/scan/repo-override.ts::receiptOf': 'receipt read by override id, display',
  'modules/scan/repo-approvals.ts::approvalsOfOwner': 'an owner own approvals list, display',
  'modules/scan/repo-scan-checks.ts::holderPart': 'staff name join for display',
  'modules/scan/repo-scan-checks.ts::presenceHolderPart': 'staff name join for display',
  'modules/apple/repo-takeover.ts::badgeStaffOf':
    'a practice row never has a badge (trigger scan_staff_badges_no_practice)',
  'modules/billing/repo-plan-change.ts::OBJECTS': 'a count or seat figure: grants no authority',
  'modules/idp/invitations/repo-provision-accept.ts::staffLink':
    'user_id is never set on a practice row (trigger scan_staff_practice_unlinked)',
  'modules/idp/invitations/repo-provision-staff.ts::LIVE_LINK':
    'user_id is never set on a practice row (trigger scan_staff_practice_unlinked)',
  'modules/idp/invitations/repo-provision-staff.ts::STAFF_SLOT':
    'a count or seat figure: grants no authority',
  'modules/idp/invitations/repo-provision-staff.ts::liveStaffCount':
    'a count or seat figure: grants no authority',
  'modules/idp/repo-sources.ts::staffLinkOrgs':
    'user_id is never set on a practice row (trigger scan_staff_practice_unlinked)',
  'modules/kiosk/repo-help-route.ts::answererSignedIn':
    'reads the staff row of an already guarded binding or badge',
  'modules/me/repo-badge-pin.ts::ownedBadge':
    'a practice row never has a badge (trigger scan_staff_badges_no_practice)',
  'modules/me/repo-badge-pin.ts::badgePinWrite':
    'a practice row never has a badge (trigger scan_staff_badges_no_practice)',
  'modules/me/repo-badge-pin.ts::setupCodeHolds':
    'a practice row never has a badge (trigger scan_staff_badges_no_practice)',
  'modules/me/repo-badges.ts::myBadgeRows':
    'a practice row never has a badge (trigger scan_staff_badges_no_practice)',
  'modules/nfc/repo-enrollments.ts::enrollScanners': 'display or Console read: grants no authority',
  'modules/nfc/repo-tag-devices.ts::jobDevices': 'display or Console read: grants no authority',
  'modules/nfc/repo-tag-history.ts::SELECT': 'display or Console read: grants no authority',
  'modules/nfc/repo-tags.ts::VIEW': 'display or Console read: grants no authority',
  'modules/orgs/repo-usage.ts::orgUsage': 'a count or seat figure: grants no authority',
  'modules/prints/repo-staff-kit.ts::approverRows': 'display or Console read: grants no authority',
  'modules/rehearsal/repo-kit.ts::staffCreator': 'display or Console read: grants no authority',
  'modules/scan/occupancy/repo.ts::VIA_JOIN': 'display or Console read: grants no authority',
  'modules/scan/repo-act-gate-preflight.ts::heldGateHolderStmt':
    'reads the staff row of an already guarded binding or badge',
  'modules/scan/repo-authority-capture.ts::staffEpochStmt':
    'reads the staff row of an already guarded binding or badge',
  'modules/scan/repo-badge-challenges.ts::badgeChallengeStmt':
    'a practice row never has a badge (trigger scan_staff_badges_no_practice)',
  'modules/scan/repo-badge-challenges.ts::consumeBadgeChallenge':
    'a practice row never has a badge (trigger scan_staff_badges_no_practice)',
  'modules/scan/repo-badge-onboarding.ts::pageStaff':
    'a practice row never has a badge (trigger scan_staff_badges_no_practice)',
  'modules/scan/repo-badge-onboarding.ts::FACTS_SQL':
    'a practice row never has a badge (trigger scan_staff_badges_no_practice)',
  'modules/scan/repo-badge-pin.ts::getBadgePin':
    'a practice row never has a badge (trigger scan_staff_badges_no_practice)',
  'modules/scan/repo-badge-setup.ts::getBadgePinChangedAt':
    'a practice row never has a badge (trigger scan_staff_badges_no_practice)',
  'modules/scan/repo-card-history.ts::CARD_HISTORY_SQL':
    'display or Console read: grants no authority',
  'modules/scan/repo-feed-scope.ts::availableReferences':
    'display or Console read: grants no authority',
  'modules/scan/repo-history-rows.ts::CLAIMED_STAFF_NAME_SQL':
    'display or Console read: grants no authority',
  'modules/scan/repo-history-rows.ts::HISTORY_JOINS':
    'display or Console read: grants no authority',
  'modules/scan/repo-identifies.ts::listIdentifyRows':
    'display or Console read: grants no authority',
  'modules/scan/repo-live-render.ts::liveRowsStmt': 'display or Console read: grants no authority',
  'modules/scan/repo-live-render.ts::livePhotoStmt': 'display or Console read: grants no authority',
  'modules/scan/repo-pin-tag.ts::pinTagStateStatement':
    'reads the staff row of an already guarded binding or badge',
  'modules/scan/repo-pin-tag.ts::staffWithTagStatement':
    'shared-PIN lookup only; flags no authority',
  'modules/scan/repo-pin-tag.ts::digestEvents': 'display or Console read: grants no authority',
  'modules/scan/repo-pin-untagged.ts::untaggedCountStatement':
    'a count or seat figure: grants no authority',
  'modules/scan/repo-practice-claims.ts::activeStaffCount':
    'a count or seat figure: grants no authority',
  'modules/scan/repo-practice-sam.ts::practiceManagerRow':
    'finds the practice manager row: no authority',
  'modules/scan/repo-practice-sam.ts::isPracticeStaff':
    'classifies a row as practice: no authority',
  'modules/scan/repo-practice-sam.ts::staffNameTaken': 'name uniqueness check: no authority',
  'modules/scan/repo-practice.ts::staffExists': 'existence check for a binding id: no authority',
  'modules/scan/repo-scan-effect-snapshots.ts::readScanEffectsStmt':
    'display or Console read: grants no authority',
  'modules/scan/repo-scanners.ts::SELECT': 'display or Console read: grants no authority',
  'modules/scan/repo-session-devices.ts::scanningSessionDevices':
    'display or Console read: grants no authority',
  'modules/scan/repo-setup-intent.ts::takenStaffNames':
    'display or Console read: grants no authority',
  'modules/scan/repo-setup-intent.ts::activeStaff': 'display or Console read: grants no authority',
  'modules/scan/repo-staff-accounts.ts::listStaffAccounts':
    'display or Console read: grants no authority',
  'modules/scan/repo-staff-activity.ts::readStaffActivity':
    'display or Console read: grants no authority',
  'modules/scan/repo-staff-link.ts::liveLinkOf':
    'user_id is never set on a practice row (trigger scan_staff_practice_unlinked)',
  'modules/scan/repo-staff-link.ts::staffLinkOf':
    'user_id is never set on a practice row (trigger scan_staff_practice_unlinked)',
  'modules/scan/repo-staff-link.ts::staffLinks':
    'user_id is never set on a practice row (trigger scan_staff_practice_unlinked)',
  'modules/scan/repo-staff-link.ts::linksOfUser':
    'user_id is never set on a practice row (trigger scan_staff_practice_unlinked)',
  'modules/scan/repo-staff-link.ts::keptLinkOrgs':
    'user_id is never set on a practice row (trigger scan_staff_practice_unlinked)',
  'modules/scan/repo-summary-extras.ts::readSummaryExtras':
    'display or Console read: grants no authority',
  'modules/scan/repo-training.ts::IN_ORG': 'display or Console read: grants no authority',
  'modules/scan/repo-training.ts::saveProgress': 'display or Console read: grants no authority',
  'modules/scan/repo-training.ts::listSignOffs': 'display or Console read: grants no authority',
  'modules/scan/repo-training.ts::signOffStatements':
    'display or Console read: grants no authority',
  'modules/scan/repo-training.ts::trainingStaffPage':
    'display or Console read: grants no authority',
  'modules/status/repo.ts::staffPinsOnRoot': 'a count or seat figure: grants no authority',
  'modules/scan/repo-staff-join.ts::linkedSessionRows':
    'user_id is never set on a practice row (trigger scan_staff_practice_unlinked)',
};

const allowed = (table: Record<string, string>, rel: string, name: string) =>
  `${rel}::${name}` in table;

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

// Every file in the Worker: each declaration that reads the staff table must carry the guard or be listed above.
const STAFF_FILES = files.filter((f) => f.rel !== 'modules/scan/staff-usable.ts');
const STAFF_READ = /\b(?:FROM|JOIN)\s+scan_staff\b(?!_)/i;

describe('every staff read carries the guard', () => {
  it('has a guard in each declaration that reads the staff table', () => {
    const bare: string[] = [];
    for (const f of STAFF_FILES)
      for (const b of blocks(f.text))
        if (
          STAFF_READ.test(b.text) &&
          !GUARD.test(b.text) &&
          !allowed(UNGUARDED_ALLOWED, f.rel, b.name)
        )
          bare.push(`${f.rel}::${b.name}`);
    expect(bare).toEqual([]);
  });

  it('counts the guard per read, not per declaration', () => {
    const short: string[] = [];
    for (const f of STAFF_FILES)
      for (const b of blocks(f.text)) {
        if (allowed(UNGUARDED_ALLOWED, f.rel, b.name)) continue;
        const reads = b.text.match(new RegExp(STAFF_READ, 'gi'))?.length ?? 0;
        const guards = b.text.match(new RegExp(GUARD, 'g'))?.length ?? 0;
        if (reads > guards) short.push(`${f.rel}::${b.name} reads ${reads}, guards ${guards}`);
      }
    expect(short).toEqual([]);
  });
});
