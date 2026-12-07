// Scan codes are stored as a digest with a sealed copy; the stored pass JSON carries a sentinel in the code's place.
// This rule keeps the code's mint, reveal and open inside the seam, and every reader of pass JSON classified.
// Run in `npm run check:rules`.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { stripComments } from './authority-scope-statements.ts';

const root = resolve(import.meta.dirname, '..');
/** Tests, for the seam rule: `*.test.ts`, `test/**` and `e2e/**` only. */
const TEST_FILE = /\.test\.tsx?$|^(?:test|e2e)\//;
/** For the pass_json classification, test helpers count as tests too. */
const PASS_JSON_TEST_FILE = /\.test\.tsx?$|^(?:test|e2e)\/|(?:^|\/)[a-z0-9-]*fixtures?\.tsx?$/;

/** The seam: the only files that may name the sentinel, mint a code, or open one. */
const SEAM = new Set([
  'tools/check-scan-code.ts',
  'src/worker/modules/passes/scan-code-at-rest.ts',
  'src/worker/modules/passes/scan-code-seal.ts',
  'src/worker/modules/passes/repo-scan-code-seal.ts',
  // Re-exports the seam's mint under its older name.
  'src/worker/modules/passes/scan-code.ts',
]);

/** Files outside the seam that call the seam's mint, reveal or open, each for the stated reason. */
const SEAM_CALLERS = new Set([
  'src/worker/modules/passes/create-row.ts',
  'src/worker/modules/passes/publish-flow-prepare.ts',
  'src/worker/modules/passes/credential-transfer-build.ts',
  // Seals the converted codes.
  'src/worker/modules/passes/scan-code-at-rest-job.ts',
  // Opens the stored pass JSON and reveals the code for the detail, public and holder views.
  'src/worker/modules/passes/stored-pass-json.ts',
  // Reveals the code the rolling mint hands to the Apple package splice.
  'src/worker/modules/passes/rolling-emit.ts',
  // Swaps a printed practice code for the reader's own practice pass code, opened through practice-kit's practiceCodeOf; test mode only.
  'src/worker/modules/scan/practice-print-alias.ts',
]);

const SEAM_CALL =
  /\b(?:revealScanCode|openPassJson|mintScanCode|freshScanCode|newScanCode|sealScanCode|readScanCodeSeal)\b/;
/** The stored-pass-json openers: they reveal a code through the seam, so the scanner side may not call them either. */
const SCANNER_OPENER = /\b(?:scanCodeOf|openStored|openStoredPassJson)\b/;
/** The test switch, under any name: a production file never flips the at-rest switches. */
const TEST_SWITCH = /\bsetAtRestForTests\b|test\/helpers\/at-rest(?:\.ts)?['"]/;
const SENTINEL = /\[\[pb-scan-code\]\]/;
const CODE_BYTES = /toBase32\(\s*fromBase64Url\(/;
const SCANNER = 'src/worker/modules/scan/';
/** The only scanner files that name the seam: the test kit, and the backfill mint in `jobs.ts`. */
const SCANNER_ALLOWED = new Set([
  'src/worker/modules/scan/test-kit.ts',
  'src/worker/modules/scan/scan-code-test-fixtures.ts',
  'src/worker/modules/scan/jobs.ts',
  // Reveals a practice pass's code through the seam to compute the kit's salted digest; the code goes no further.
  'src/worker/modules/scan/practice-kit.ts',
  // Reveals each practice pass's code through the seam for the "No printout" sheet; a pass with no readable seal is left out.
  'src/worker/modules/scan/practice-codes.ts',
]);

/** The request contracts a scanner or tag reader posts to. A digest or roster hash is never a code input. */
const CODE_CONTRACT =
  /^src\/shared\/contracts\/(?:scan[a-z-]*|scanners[a-z-]*|scanning[a-z-]*|tag-records|nfc[a-z-]*|guest-codes)\.ts$/;
/** The reviewed hash fields: an approval request's `requestHash`, and a tag choice's `entryHash` (no server code reads it). */
const REVIEWED_HASH_FIELDS = new Set(['requestHash', 'entryHash']);
/** The practice kit's salted digest of a practice code, computed server-side from the revealed code: reviewed in this contract only. */
const REVIEWED_HASH_FIELDS_BY_FILE = new Map([
  ['src/shared/contracts/scan-practice-kit.ts', new Set(['codeDigest', 'hash'])],
]);

/** Every non-test file that names `pass_json`, each classified in the design's table of stores and readers. */
const PASS_JSON_READERS = new Set([
  'src/worker/modules/broadcasts/repo-target.ts',
  'src/worker/modules/delivery/email.ts',
  'src/worker/modules/delivery/repo-binding.ts',
  'src/worker/modules/me/pass-snapshot.ts',
  'src/worker/modules/me/repo-bundle.ts',
  'src/worker/modules/me/repo.ts',
  'src/worker/modules/me/service.ts',
  'src/worker/modules/org-lifecycle/repo-export.ts',
  'src/worker/modules/passes/repo-boundaries.ts',
  'src/worker/modules/passes/repo-credential-transfer-finish.ts',
  'src/worker/modules/passes/repo-credential-transfer-read.ts',
  'src/worker/modules/passes/repo-history.ts',
  'src/worker/modules/passes/repo-read-pass.ts',
  'src/worker/modules/passes/repo-read-publish-bundle.ts',
  'src/worker/modules/passes/repo-scan-code-at-rest.ts',
  'src/worker/modules/passes/repo-write-insert-statement.ts',
  'src/worker/modules/passes/repo-write-publish.ts',
  // These two read template_versions.pass_json (colours, data signals): no code.
  'src/worker/modules/prints/repo-staff-kit-signals.ts',
  'src/worker/modules/prints/repo-staff-kit.ts',
  'src/worker/modules/public/repo.ts',
  'src/worker/modules/retention/repo-sweep.ts',
  'src/worker/modules/scan/act-value-result.ts',
  'src/worker/modules/scan/badge-pass-active.ts',
  'src/worker/modules/scan/repo-badge-reads.ts',
  'src/worker/modules/scan/repo-history-provenance.ts',
  'src/worker/modules/scan/repo-live-template-snapshot.ts',
  'src/worker/modules/scan/repo-lookup-backfill.ts',
  'src/worker/modules/scan/repo-lookup-candidate.ts',
  'src/worker/modules/scan/repo-lookup.ts',
  'src/worker/modules/scan/repo-wallet-snapshot.ts',
  'src/worker/modules/scan/test-kit.ts',
  'src/worker/modules/templates/repo-persist.ts',
  'src/worker/modules/templates/repo-sync-checks.ts',
  'src/worker/modules/templates/repo-sync.ts',
  'src/worker/modules/templates/repo.ts',
  'src/worker/modules/templates/sync-content.ts',
  'src/worker/modules/wallet-providers/repo-callbacks.ts',
  'src/worker/modules/wallet-providers/repo-google-messages.ts',
  'src/worker/modules/wallet-providers/repo-instance-prior.ts',
  'src/worker/modules/wallet-providers/repo-offers.ts',
  'src/worker/modules/workbench/repo-device-pass.ts',
  'src/worker/platform/authority-columns.ts',
  'tools/lib/bootstrap-tenancy.ts',
]);

/** SQL that compares `scan_code` with a parameter (`?`, `?1`, the column on either side), or a builder object keyed `scan_code`: the parameter must be the stored spelling (digest when the column is on). */
const SCAN_CODE_COMPARE =
  /scan_code\s*(?:=|IS|IN)\s*\(?\s*\?|\?\d*\s*=\s*\w*\.?scan_code\b|\bscan_code\??[ \t]*:[ \t]*(?![ \t]|string\b)/i;
/** Files that do, each reviewed to pass the stored spelling and nothing else. A new one fails until reviewed. */
const SCAN_CODE_COMPARERS = new Set([
  'src/worker/modules/scan/repo-resolve-candidates.ts',
  'src/worker/modules/scan/repo-spec-pass.ts',
  'src/worker/modules/scan/repo-badge-reads.ts',
  'src/worker/modules/scan/repo-search.ts',
  'src/worker/modules/scan/repo-lookup-code.ts',
  // Matches the stored digest of a code key, computed by the service.
  'src/worker/modules/scan/repo-practice-livecode.ts',
  // Matches the stored digest of a printed code key, computed by the alias.
  'src/worker/modules/scan/repo-practice-print.ts',
  // These match or set the column through a builder object, each with the stored spelling.
  'src/worker/modules/passes/repo-scan-code-seal.ts',
  'src/worker/modules/passes/repo-credential-transfer-finish.ts',
  'src/worker/modules/passes/repo-scan-code-at-rest.ts',
  'src/worker/modules/passes/repo-write-publish.ts',
  'src/worker/modules/scan/act-check-in-facts.ts',
  'src/worker/modules/scan/repo-lookup-backfill.ts',
  // These two match a pass by its own stored columns, not by a presented code.
  'src/worker/modules/public/repo.ts',
  'src/worker/modules/wallet-providers/repo-offers.ts',
]);

/** A SELECT list that names the `scan_code` column. */
const SCAN_CODE_SELECT =
  /\bSELECT\b(?:(?!\bFROM\b)[^;])*?\bscan_code\b(?:(?!\bFROM\b)[^;])*?\bFROM\b|\bscan_code\s+AS\b/is;
/** Files whose SELECT reads the column, each reviewed: the value is a digest and goes no further than the stated use. */
const SCAN_CODE_READERS = new Set([
  // Row mapping: the value becomes `Pass.scanCodeDigest`.
  'src/worker/modules/me/repo.ts',
  // Digest in, revealed through the seam with the seal.
  'src/worker/modules/passes/repo-rolling-emit.ts',
  // The conversion reads the plaintext of an unconverted row to seal it.
  'src/worker/modules/passes/repo-scan-code-at-rest.ts',
  // Hashed to a roster or code hash on the server; never returned.
  'src/worker/modules/scan/repo-approvals.ts',
  'src/worker/modules/scan/repo-override.ts',
  'src/worker/modules/scan/repo-roster.ts',
  // A kit row's digest: salted for the kit, or revealed through the seam by `practice-codes.ts` and `practice-kit.ts`.
  'src/worker/modules/scan/repo-practice.ts',
  // The print passes' digests: salted for the kit by `practice-kit.ts`, which opens them through the seal.
  'src/worker/modules/scan/repo-practice-print.ts',
  'src/worker/modules/scan/repo-practice-codes.ts',
  // The history's private-values list scrubs the digest from what a history shows.
  'src/worker/modules/scan/repo-pending-display-history.ts',
  'src/worker/modules/scan/repo-history-row-flags.ts',
  // The identify policy projection scrubs the digest from what it shows, as the history does.
  'src/worker/modules/scan/repo-identifies.ts',
]);

/** A non-test module file that selects the `scan_code` column and is not on the reviewed list. */
export function unreviewedScanCodeRead(rel: string, text: string): string[] {
  if (PASS_JSON_TEST_FILE.test(rel) || !rel.startsWith('src/worker/modules/')) return [];
  if (SCAN_CODE_READERS.has(rel)) return [];
  return SCAN_CODE_SELECT.test(stripComments(text).text)
    ? [`${rel}: selects scan_code, a digest; review it and add it to SCAN_CODE_READERS`]
    : [];
}

/** Violations in one file: `file: reason`. Comments are not code, so they are not searched. */
export function scanCodeViolations(rel: string, text: string): string[] {
  if (TEST_FILE.test(rel) || SEAM.has(rel)) return [];
  const code = stripComments(text).text;
  const out: string[] = [];
  if (TEST_SWITCH.test(code))
    out.push(`${rel}: reaches the at-rest test switch from non-test code`);
  if (SENTINEL.test(code)) out.push(`${rel}: names the scan-code sentinel outside the seam`);
  if (CODE_BYTES.test(code)) out.push(`${rel}: mints scan-code bytes outside the seam`);
  if (rel.startsWith(SCANNER) && !SEAM_CALL.test(code) && SCANNER_OPENER.test(code)) {
    if (!SCANNER_ALLOWED.has(rel))
      out.push(`${rel}: the scanner side never reveals, opens or mints a scan code`);
  }
  if (SEAM_CALL.test(code)) {
    if (rel.startsWith(SCANNER)) {
      if (!SCANNER_ALLOWED.has(rel))
        out.push(`${rel}: the scanner side never reveals, opens or mints a scan code`);
    } else if (!SEAM_CALLERS.has(rel))
      out.push(`${rel}: reveals, opens or mints a scan code outside the reviewed callers`);
  }
  return out;
}

/** A hash or digest field in a code-bearing contract that is not on the reviewed list, or any field named for the scan code. */
export function contractCodeFields(rel: string, text: string): string[] {
  if (!CODE_CONTRACT.test(rel) || TEST_FILE.test(rel)) return [];
  const names = new Set(
    [...stripComments(text).text.matchAll(/\b([A-Za-z_][A-Za-z0-9_]*)\s*:/g)].map(
      (m) => m[1] ?? '',
    ),
  );
  const out: string[] = [];
  for (const name of names) {
    if (/scan_?code/i.test(name)) out.push(`${rel}: field ${name} names the scan code`);
    else if (
      /hash|digest/i.test(name) &&
      !REVIEWED_HASH_FIELDS.has(name) &&
      !REVIEWED_HASH_FIELDS_BY_FILE.get(rel)?.has(name)
    )
      out.push(`${rel}: field ${name} is a hash or digest outside the reviewed list`);
  }
  return out;
}

/** A non-test worker or tools file that names `pass_json` and has no class. */
export function unclassifiedPassJson(rel: string, text: string): string[] {
  if (PASS_JSON_TEST_FILE.test(rel) || !/^(?:src\/worker|tools)\//.test(rel)) return [];
  if (PASS_JSON_READERS.has(rel) || rel === 'tools/check-scan-code.ts') return [];
  return /pass_json/.test(stripComments(text).text)
    ? [
        `${rel}: reads pass_json without a class; add it to the scan-code design table and PASS_JSON_READERS`,
      ]
    : [];
}

/** A non-test file whose SQL compares `scan_code` with a parameter and is not on the reviewed list. */
export function unreviewedScanCodeCompare(rel: string, text: string): string[] {
  if (PASS_JSON_TEST_FILE.test(rel) || !/^(?:src\/worker|tools)\//.test(rel)) return [];
  if (SCAN_CODE_COMPARERS.has(rel) || rel === 'tools/check-scan-code.ts') return [];
  return SCAN_CODE_COMPARE.test(stripComments(text).text)
    ? [`${rel}: compares scan_code with a parameter; review it and add it to SCAN_CODE_COMPARERS`]
    : [];
}

function* sources(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name !== 'node_modules') yield* sources(path);
    } else if (/\.tsx?$/.test(name)) yield path;
  }
}

if (import.meta.main) {
  const problems: string[] = [];
  for (const top of ['src', 'tools', 'workers'])
    for (const file of sources(join(root, top))) {
      const rel = relative(root, file);
      const text = readFileSync(file, 'utf8');
      problems.push(
        ...scanCodeViolations(rel, text),
        ...unclassifiedPassJson(rel, text),
        ...unreviewedScanCodeCompare(rel, text),
        ...unreviewedScanCodeRead(rel, text),
        ...contractCodeFields(rel, text),
      );
    }
  if (problems.length > 0) {
    process.stderr.write(`${problems.join('\n')}\n`);
    process.exit(1);
  }
}
