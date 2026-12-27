// Scan codes are stored as a digest with a sealed copy; the stored pass JSON carries a sentinel in the code's place.
// This rule keeps the code's mint, reveal and open inside the seam, and every reader of pass JSON classified.
// Run in `npm run check:rules`.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { stripComments } from './authority-scope-statements.ts';
import { PASS_JSON_READERS } from './check-scan-code-pass-json.ts';
import {
  unreviewedScanCodeItem,
  unreviewedScanCodeName,
  unreviewedStarSelect,
} from './check-scan-code-select.ts';
import { reExportedOpeners, unlistedWrappers, wrapperNames } from './check-scan-code-wrappers.ts';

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
  // Test fixtures that read a kit pass's code back through `revealedCode`.
  'src/worker/modules/passes/pass-test-fixtures.ts',
  'src/worker/modules/passes/scan-code-test-fixtures.ts',
  'src/worker/modules/prints/pdf-test-fixtures.ts',
  // Open a pass's code through the stored-code seal API to derive its QuadCode; only the QuadCode leaves.
  'src/worker/modules/quad-codes/pass-quad.ts',
  'src/worker/modules/quad-codes/service.ts',
  // Shows the pass's QuadCode (quadCodeOfPass) on the Console detail; the code itself is not returned by this path.
  'src/worker/modules/passes/detail.ts',
  // The holder's own pass (portal) and the public pass page show its QuadCode, only where the barcode is shown.
  'src/worker/modules/me/service.ts',
  'src/worker/modules/public/routes.ts',
]);

const SEAM_CALL =
  /\b(?:revealScanCode|openPassJson|mintScanCode|freshScanCode|newScanCode|sealScanCode|readScanCodeSeal|readScanCodeSeals)\b/;
/** The stored-pass-json openers: they reveal a code through the seam, so the scanner side may not call them either. */
const SCANNER_OPENER =
  /\b(?:scanCodeOf|scanCodesOf|openStored|openStoredPassJson|quadOfPassRow|quadsOfPassRows)\b/;
type Wrappers = Readonly<Record<string, readonly string[]>>;
/** Exports of SEAM_CALLERS (or SCANNER_ALLOWED) files that return an opened code: openers themselves, so an importer must be a reviewed caller too. */
const WRAPPERS: Wrappers = {
  // Resolves a kit pass's code for a test.
  'src/worker/modules/scan/scan-code-test-fixtures.ts': ['revealedCode'],
  // Reveals a practice pass's code for the print alias and the kit's print sheet.
  'src/worker/modules/scan/practice-kit.ts': ['practiceCodeOf'],
  // Open a pass's code through the seam to derive its QuadCode; callers take only the derived QuadCode.
  'src/worker/modules/quad-codes/pass-quad.ts': ['quadsOfPassRows'],
  'src/worker/modules/quad-codes/service.ts': ['quadCodeOfPass'],
};
/** Exports of reviewed callers that call an opener but do not hand back a bare code: each builds or mints a result that carries it to its one stated use. */
const REVIEWED_EXPORTS: Wrappers = {
  // Fixture kits for tests; they hand back helpers, never a stored code.
  'src/worker/modules/passes/pass-test-fixtures.ts': ['setupKit'],
  'src/worker/modules/passes/scan-code-test-fixtures.ts': ['setupCodeKit', 'codeToolsOf'],
  'src/worker/modules/prints/pdf-test-fixtures.ts': ['pdfKit'],
  'src/worker/modules/scan/test-kit.ts': ['setupScanKit'],
  'src/worker/modules/passes/create-row.ts': ['createPassRowWithRelease'],
  'src/worker/modules/passes/credential-transfer-build.ts': ['buildTransfer'],
  'src/worker/modules/passes/publish-flow-prepare.ts': ['preparePublishAttempt'],
  // The mint carries the opened code as `scanCode` for the holder's own code (holder-code.ts, its one importer); a new importer needs review.
  'src/worker/modules/passes/rolling-emit.ts': ['mintRolling'],
  'src/worker/modules/scan/jobs.ts': ['backfillScanLookups'],
  // The sheet carries each practice code to the signed-in practice device (routes-practice-device.ts, its one importer); a new importer needs review.
  'src/worker/modules/scan/practice-codes.ts': ['practiceCodes'],
  // Returns the reader's own practice pass code for a printed practice code; test mode, own kit only; the caller forwards it into the scan path, never logs or returns it to the client. Its callers: scan/routes.ts (resolve, act) and scan/batch.ts; a new caller needs review.
  'src/worker/modules/scan/practice-print-alias.ts': ['practicePrintAliasOf'],
  // Builds the pass detail every pass route returns (get, create, renew, stamps, connection bind): the opened pass JSON, as before D04-01, plus the derived QuadCode, behind each route's own pass read check. A new importer needs review.
  'src/worker/modules/passes/detail.ts': ['detailOf'],
  // Returns the holder's own pass with the derived QuadCode where the barcode is shown, never the code; a new importer needs review.
  'src/worker/modules/me/service.ts': ['getMyPass'],
  // Returns each rostered pass's QuadCode tag (through quadsOfPassRows), never the code.
  'src/worker/modules/scan/roster-quad.ts': ['rosterQuads'],
};
const NEVER = /(?!)/;
const wrapperCall = (w: Wrappers): RegExp => {
  const names = wrapperNames(w);
  return names.length > 0 ? new RegExp(`\\b(?:${names.join('|')})\\b`) : NEVER;
};
const merged = (w: Wrappers): Wrappers => ({ ...REVIEWED_EXPORTS, ...w });
const BASE_OPENER = new RegExp(`${SEAM_CALL.source}|${SCANNER_OPENER.source}`);
const anyOpener = (w: Wrappers): RegExp =>
  new RegExp(`${SEAM_CALL.source}|${SCANNER_OPENER.source}|${wrapperCall(w).source}`);
/** Module names of the seam files, for `export * from`. */
const SEAM_MODULES = (): string[] =>
  [...SEAM].map(
    (f) =>
      f
        .replace(/\.tsx?$/, '')
        .split('/')
        .pop() ?? '',
  );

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
  // Practice print alias runs inside the scan resolve/act/batch path and swaps the code in memory before the lookup; the revealed code never leaves the server.
  'src/worker/modules/scan/practice-print-alias.ts',
  // Opens each rostered pass's code through quad-codes/pass-quad.ts to derive its QuadCode tag for the roster; only the tag leaves.
  'src/worker/modules/scan/roster-quad.ts',
]);

/** The request contracts a scanner or tag reader posts to. A digest or roster hash is never a code input. */
const CODE_CONTRACT =
  /^src\/shared\/contracts\/(?:scan[a-z-]*|scanners[a-z-]*|scanning[a-z-]*|tag-records|nfc[a-z-]*|guest-codes)\.ts$/;
/** The reviewed hash fields: an approval request's `requestHash`, and a tag choice's `entryHash` (no server code reads it). */
const REVIEWED_HASH_FIELDS = new Set(['requestHash', 'entryHash']);
/** The practice kit's salted digest of a practice code, computed server-side from the revealed code: reviewed in this contract only. */
const REVIEWED_HASH_FIELDS_BY_FILE = new Map([
  // Policy, presentation terms and approved member selection commitments never perform pass lookup.
  ['src/shared/contracts/scan-batch-item.ts', new Set(['policyDigest'])],
  ['src/shared/contracts/scan-parties.ts', new Set(['digest'])],
  ['src/shared/contracts/scan-profile-checks.ts', new Set(['termsDigest'])],
  ['src/shared/contracts/scan-profile-desk.ts', new Set(['noticeDigest'])],
  // A signed exclusive allocation binds the unit to its allocation id and stored digest.
  ['src/shared/contracts/scan-unit-allocation.ts', new Set(['policyDigest', 'unitDigest'])],
  ['src/shared/contracts/scan-practice-kit.ts', new Set(['codeDigest', 'hash'])],
]);

/** SQL that compares `scan_code` with a parameter (`?`, `?1`, the column on either side), or a builder object keyed `scan_code`: the parameter must be the stored spelling (digest when the column is on). */
const SCAN_CODE_COMPARE =
  /scan_code\s*(?:=|IS|IN)\s*\(?\s*\?|\?\d*\s*=\s*\w*\.?scan_code\b|\bscan_code\??[ \t]*:[ \t]*(?![ \t]|string\b)/i;
/** Files that do, each reviewed to pass the stored spelling and nothing else. A new one fails until reviewed. */
const SCAN_CODE_COMPARERS = new Set([
  // The reservation checks the observed digest still belongs to the allocated ticket.
  'src/worker/modules/credential-offline/repo-allocations.ts',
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
  // Only the per-allocation commitment derived by venue-writer leaves the Worker.
  'src/worker/modules/credential-offline/repo-allocations.ts',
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

/** Files that select every `passes` column (`SELECT *`, `p.*`), each feeding `mapPass`, which keeps the digest as `scanCodeDigest`. */
const STAR_SELECTS = new Set([
  // The bundle email's pass rows, typed `PassDbRow`.
  'src/worker/modules/bundles/repo.ts',
  // Per-template counts over a derived table; no row leaves the query.
  'src/worker/modules/metrics/repo-activity.ts',
  // The org purge reads whole rows to remove them.
  'src/worker/modules/org-lifecycle/repo-purge.ts',
  // The sandbox reset reads whole rows for `mapPass`.
  'src/worker/modules/sandbox/repo.ts',
  // Counts over a selection: nothing but the totals leaves the query.
  'src/worker/modules/scan/repo-counts-query.ts',
  // The lookup backfill derives hashes in SQL; the row is not returned.
  'src/worker/modules/scan/repo-lookup-backfill.ts',
  // PASS_SELECT, the one projection every pass read shares.
  'src/worker/modules/passes/repo-map.ts',
  // Erasure reads the whole row to remove it.
  'src/worker/modules/data-requests/repo-erase.ts',
  // Retention sweep reads deleted rows to purge them.
  'src/worker/modules/passes/repo-ops-retention.ts',
  // The credential transfer reads the pass row it moves.
  'src/worker/modules/passes/repo-credential-transfer-read.ts',
]);

/** A non-test worker file that selects the `scan_code` column, by name, by star, or through a constant, and is not on the reviewed list. */
export function unreviewedScanCodeRead(rel: string, text: string): string[] {
  if (PASS_JSON_TEST_FILE.test(rel) || !rel.startsWith('src/worker/')) return [];
  const out = [
    ...unreviewedStarSelect(rel, text, STAR_SELECTS),
    ...unreviewedScanCodeItem(rel, text, SCAN_CODE_READERS),
    ...unreviewedScanCodeName(rel, text, new Set([...SCAN_CODE_READERS, ...SCAN_CODE_COMPARERS])),
  ];
  if (
    out.length === 0 &&
    !SCAN_CODE_READERS.has(rel) &&
    SCAN_CODE_SELECT.test(stripComments(text).text)
  )
    out.push(`${rel}: selects scan_code, a digest; review it and add it to SCAN_CODE_READERS`);
  return out;
}

/** Violations in one file: `file: reason`. Comments are not code, so they are not searched. */
export function scanCodeViolations(
  rel: string,
  text: string,
  wrappers: Wrappers = WRAPPERS,
): string[] {
  if (TEST_FILE.test(rel) || SEAM.has(rel)) return [];
  const code = stripComments(text).text;
  const out: string[] = [];
  const opener = anyOpener(wrappers);
  out.push(...reExportedOpeners(rel, text, opener, SEAM_MODULES()));
  if (SEAM_CALLERS.has(rel) || SCANNER_ALLOWED.has(rel))
    out.push(...unlistedWrappers(rel, text, opener, merged(wrappers), BASE_OPENER));
  const seamCall = new RegExp(`${SEAM_CALL.source}|${wrapperCall(wrappers).source}`);
  if (TEST_SWITCH.test(code))
    out.push(`${rel}: reaches the at-rest test switch from non-test code`);
  if (SENTINEL.test(code)) out.push(`${rel}: names the scan-code sentinel outside the seam`);
  if (CODE_BYTES.test(code)) out.push(`${rel}: mints scan-code bytes outside the seam`);
  if (rel.startsWith(SCANNER) && !seamCall.test(code) && SCANNER_OPENER.test(code)) {
    if (!SCANNER_ALLOWED.has(rel))
      out.push(`${rel}: the scanner side never reveals, opens or mints a scan code`);
  }
  if (seamCall.test(code)) {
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
