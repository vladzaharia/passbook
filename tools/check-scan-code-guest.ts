// Guest codes are sealed like scan codes: this keeps their mint, reveal and seal storage inside a seam, every caller listed.
// Used by check-scan-code.ts; run in `npm run check:rules`.
import { stripComments } from './authority-scope-statements.ts';
import { unlistedWrappers } from './check-scan-code-wrappers.ts';

const TEST_FILE = /\.test\.tsx?$|^(?:test|e2e)\//;
const WORKER_OR_TOOLS = /^(?:src\/worker|tools)\//;

/** The guest seam: the only files that open a guest code, mint one, or name the mark's literal. */
export const GUEST_SEAM = new Set([
  'tools/check-scan-code-guest.ts',
  'src/worker/modules/passes/guest-code-seal.ts',
  'src/worker/modules/passes/repo-guest-code-seal.ts',
  // Mints and reserves guest codes; re-exports the seam's digest.
  'src/worker/modules/kiosk/guest-code.ts',
]);

/** Openers, minters, sealers and digesters of a guest code. */
export const GUEST_CALL =
  /\b(?:revealGuestCode|readGuestCodeSeal|sealGuestCode|guestCodeDigest|guestBuildInput|newGuestCode|reserveGuestCode|withGuestCode|insertGuestCodeSeal|upsertGuestCodeSeal|openGuestMark)\b/;

/** Files outside the seam that call one, each for the stated reason. */
export const GUEST_CALLERS = new Set([
  // Opens the stored pass JSON; `openGuestMark` reveals the guest code from its seal into the holder, detail and public views.
  'src/worker/modules/passes/stored-pass-json.ts',
  // Holder projection: shows the guest code opened through `openGuestMark`; the code goes to the holder's own view only.
  'src/worker/modules/passes/rolling-holder.ts',
  // Reveals the current code from its seal to rebuild the pass on publish; the code is signed into the pass, never stored.
  'src/worker/modules/passes/publish-flow-prepare.ts',
  // Writes the rotated guest seal in the publish batch; handles a sealed value only.
  'src/worker/modules/passes/publish-flow-commit.ts',
  // Reserves a code and seals it for a transferred pass; the sealed copy is stored, the code goes into the build input.
  'src/worker/modules/passes/credential-transfer-guest.ts',
  // Writes or deletes the guest seal when a transfer finishes; handles a sealed value only.
  'src/worker/modules/passes/repo-credential-transfer-finish.ts',
  // Mints the code for a new guest pass (withGuestCode); the code goes into the build input, the seal into the create batch.
  'src/worker/modules/passes/create-row.ts',
  // Inserts the new pass's guest seal in the create batch; handles a sealed value only.
  'src/worker/modules/passes/create-records.ts',
  // Builds the personalization with the guest code for signing; the code is signed into the pass, never stored.
  'src/worker/modules/passes/builder.ts',
  // Conversion job: digests and seals codes found in plaintext rows.
  'src/worker/modules/passes/guest-code-at-rest-job.ts',
  // Conversion repo: writes the converted guest seal; handles a sealed value only.
  'src/worker/modules/passes/repo-guest-code-at-rest.ts',
  // Reserves a fresh code and seals it for a rotation; the new seal goes to the publish batch, the code to the build input.
  'src/worker/modules/kiosk/rotate-guest-code.ts',
  // Shows the holder's pass.json (holderViewJson), guest code opened; goes to the signed-in holder only.
  'src/worker/modules/me/service.ts',
  // Public view and presentation of a pass (holderViewJson), guest code opened; goes to the holder's link only.
  'src/worker/modules/public/presentation.ts',
  'src/worker/modules/public/service.ts',
  // Digests the typed code to look up its pass; the typed value is never stored or returned.
  'src/worker/modules/kiosk/code-entry.ts',
  // Test fixtures that seal or reveal a guest code to seed or read back a pass.
  'src/worker/modules/keys/rotation-seals-test-fixtures.ts',
]);

/** Guest-caller exports that hand back pass JSON with the guest code opened into it: an importer must be listed too. */
export const GUEST_WRAPPERS: Readonly<Record<string, readonly string[]>> = {
  // The holder's pass.json for the account and public views; importers are me/service.ts, public/presentation.ts and public/service.ts.
  'src/worker/modules/passes/rolling-holder.ts': ['holderViewJson'],
};

/** Guest-caller exports that call an opener but carry the code only to a stated use. */
export const GUEST_REVIEWED_EXPORTS: Readonly<Record<string, readonly string[]>> = {
  // Return stored pass JSON with the guest code opened in, as they open the scan code; their importers are already listed under the scan-code rule (openStored is a scan-code opener), so a new importer is reviewed there.
  'src/worker/modules/passes/stored-pass-json.ts': ['openStored', 'openGuestMark'],
  // The code goes into the signed pass build (buildArtifact, its importers) and the seal into the batch; nothing returns it bare.
  'src/worker/modules/passes/builder.ts': ['buildArtifact'],
  'src/worker/modules/passes/create-row.ts': ['createPassRowWithRelease'],
  'src/worker/modules/passes/create-records.ts': ['addCreateStatements'],
  'src/worker/modules/passes/credential-transfer-guest.ts': ['buildFinishedTransfer'],
  'src/worker/modules/passes/publish-flow-prepare.ts': ['preparePublishAttempt'],
  'src/worker/modules/passes/publish-flow-commit.ts': ['commitPublishArtifact'],
  'src/worker/modules/passes/repo-credential-transfer-finish.ts': ['finishTransferBatch'],
  // Seals the plaintext found in a row; returns the seal and digest, not the code.
  'src/worker/modules/passes/repo-guest-code-at-rest.ts': ['prepareGuestConversion'],
  // Rotation and settle: the new code reaches the pass build and the seal, and the rotating staff member's response (routes-guest-code.ts, its one importer); a new importer needs review.
  'src/worker/modules/kiosk/rotate-guest-code.ts': ['rotateGuestCode', 'settleGuestCode'],
  // The public page model and presentation carry the opened pass.json to the holder's own page render (routes.ts, preview.ts); a new importer needs review.
  'src/worker/modules/public/presentation.ts': ['presentationForPass'],
  'src/worker/modules/public/service.ts': ['pageModel'],
  // Test fixture: seeds sealed rows for the rotation tests.
  'src/worker/modules/keys/rotation-seals-test-fixtures.ts': ['seedSealPlaces'],
};

const wrapperAlt = Object.values(GUEST_WRAPPERS).flat().join('|');
const GUEST_ANY = new RegExp(`${GUEST_CALL.source}|\\b(?:${wrapperAlt})\\b`);

const GUEST_TABLES = /\bpass_guest_code_seals\b|\bpass_guest_codes\b/;
/** Files that name the sealed-code table or the digest index, each for the stated reason. */
export const GUEST_TABLE_FILES = new Set([
  // Seal inserts, upserts and reads (the seam), and the digest index repo.
  'src/worker/modules/passes/repo-guest-code-seal.ts',
  'src/worker/modules/kiosk/repo-guest-codes.ts',
  // Writers of the seal in the same batch as the pass: create, transfer finish, conversion.
  'src/worker/modules/passes/repo-credential-transfer-finish.ts',
  'src/worker/modules/passes/repo-guest-code-at-rest.ts',
  // Table grants for the create and transfer batches (write the seal, nothing read).
  'src/worker/modules/passes/create-grant.ts',
  'src/worker/modules/passes/credential-transfer-grant.ts',
  // Erasure removes the seal and the digest index row with the pass.
  'src/worker/modules/data-requests/repo-scrub-grants.ts',
  'src/worker/modules/data-requests/repo-scrub.ts',
  // KEK rewrap and reseal: read and rewrite the wrapped key and ciphertext in place; the code is never opened.
  'src/worker/modules/keys/rewrap-tables.ts',
  'src/worker/modules/keys/repo-rewrap.ts',
  'src/worker/modules/keys/repo-rewrap-pass-seals.ts',
  'src/worker/modules/keys/repo-reseal.ts',
  // Test fixture: inserts a sealed row to rotate.
  'src/worker/modules/keys/rotation-seals-test-fixtures.ts',
  // The export leaves the sealed table out; the org plan deletes the index rows with the org.
  'src/worker/modules/org-lifecycle/repo-export-excluded.ts',
  'src/worker/modules/org-lifecycle/repo-plan.ts',
  // Authority tables: scope metadata naming the table, no access.
  'src/worker/platform/authority-bearing-tables.ts',
  'src/worker/platform/authority-granted.ts',
  'src/worker/platform/authority-tables.ts',
]);

const GUEST_LITERAL = /\[\[pb-guest-code/;
const TOP_LEVEL = /^$/;

/** Violations in one file: a guest-code opener, table or literal outside the reviewed files. */
export function guestCodeViolations(rel: string, text: string): string[] {
  if (TEST_FILE.test(rel) || GUEST_SEAM.has(rel) || !WORKER_OR_TOOLS.test(rel)) return [];
  const code = stripComments(text).text;
  const out: string[] = [];
  if (GUEST_LITERAL.test(code)) out.push(`${rel}: names the guest-code mark outside the seam`);
  if (GUEST_ANY.test(code)) {
    if (!GUEST_CALLERS.has(rel))
      out.push(`${rel}: reveals, opens, seals or mints a guest code outside the reviewed callers`);
    else
      out.push(
        ...unlistedWrappers(
          rel,
          text,
          GUEST_ANY,
          { ...GUEST_REVIEWED_EXPORTS, ...GUEST_WRAPPERS },
          TOP_LEVEL,
        ),
      );
  }
  if (GUEST_TABLES.test(code) && !GUEST_TABLE_FILES.has(rel))
    out.push(`${rel}: names the guest seal table or digest index outside the reviewed files`);
  return out;
}
