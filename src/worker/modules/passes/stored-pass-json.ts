import type { PassJson, Personalization } from '../../../passkit/types.ts';
import type { Mode } from '../../../shared/contracts/common.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { guestTextOfPass } from '../quad-codes/guest-text.ts';
import { passQuadText } from '../quad-codes/pass-text.ts';
import { readScanCodeSeal, readScanCodeSeals } from './repo-scan-code-seal.ts';
import {
  atRest,
  hasGuestSentinel,
  hasQuadSentinel,
  openGuestJson,
  openPassJson,
  openQuadJson,
  SCAN_CODE_SENTINEL,
  type StoredPassJson,
  stripGuestJson,
  stripQuadJson,
  stripScanCode,
} from './scan-code-at-rest.ts';
import { revealScanCode, sealMissing } from './scan-code-seal.ts';

type PassRef = { id: string; orgId: string; scanCodeDigest: string | null };

/** The stored pass.json carries the device auth token; it never leaves the server. */
export function readStoredPassJson(raw: string | null): StoredPassJson {
  const json = (raw ? JSON.parse(raw) : {}) as PassJson;
  delete json.authenticationToken;
  return json as StoredPassJson;
}

/** The pass's scan code for a surface that shows it: opened from the seal (the column while an unconverted row still holds the code). */
export async function scanCodeOf(
  ctx: Pick<ServiceContext, 'env'>,
  pass: PassRef,
): Promise<string | null> {
  return revealScanCode(ctx.env, pass, await readScanCodeSeal(ctx.env.DB, pass.orgId, pass.id));
}

/**
 * `scanCodeOf` for many passes of one org and mode: the seals come in chunked reads, each pass opens on its
 * own. A pass whose code cannot be opened is `rejected` with the error `scanCodeOf` would throw; the rest
 * are unaffected.
 */
export async function scanCodesOf(
  ctx: Pick<ServiceContext, 'env'>,
  scope: { orgId: string; mode: Mode },
  passes: readonly { id: string; scanCodeDigest: string | null }[],
): Promise<Map<string, PromiseSettledResult<string | null>>> {
  const seals = await readScanCodeSeals(
    ctx.env.DB,
    scope.orgId,
    scope.mode,
    passes.filter((p) => p.scanCodeDigest !== null).map((p) => p.id),
  );
  const settled = await Promise.allSettled(
    passes.map((p) =>
      revealScanCode(ctx.env, { ...p, orgId: scope.orgId }, seals.get(p.id) ?? null),
    ),
  );
  return new Map(passes.map((p, i) => [p.id, settled[i] as PromiseSettledResult<string | null>]));
}

/** A stored JSON that holds the sentinel with no code to put in its place cannot be shown: `SCAN_CODE_SEAL_MISSING`. */
export function assertCodeForSentinel(stored: object, code: string | null): void {
  if (code === null && JSON.stringify(stored).includes(SCAN_CODE_SENTINEL)) throw sealMissing();
}

/**
 * A stored pass.json with the scan code in place, for a surface that shows it. While the stored JSON holds
 * the code itself it is returned as read, with no further read. `code` is the pass's already opened code
 * (`undefined` to open it here). A pass whose code cannot be opened answers `SCAN_CODE_SEAL_MISSING`.
 */
export async function openStored(
  ctx: Pick<ServiceContext, 'env'>,
  pass: PassRef,
  stored: StoredPassJson,
  code?: string | null,
): Promise<PassJson> {
  const withGuest = await openGuest(ctx, pass, stored);
  const needsCode = atRest.redact || hasQuadSentinel(withGuest);
  const opened = !needsCode ? null : code === undefined ? await scanCodeOf(ctx, pass) : code;
  const withQuad = await openQuad(ctx, pass, withGuest, opened);
  if (!atRest.redact) return withQuad;
  assertCodeForSentinel(withQuad, opened);
  return opened === null ? withQuad : openPassJson(withQuad as StoredPassJson, opened);
}

/** A stored JSON holding the guest sentinel with the pass's guest code derived in its place (emit). */
export async function openGuest<T extends PassJson>(
  ctx: Pick<ServiceContext, 'env'>,
  pass: { id: string; orgId: string },
  json: T,
): Promise<T> {
  if (!hasGuestSentinel(json)) return json;
  const text = await guestTextOfPass(ctx, pass);
  return text === null ? stripGuestJson(json) : openGuestJson(json, text);
}

/** A stored JSON holding the QuadCode sentinel with the pass's text derived in its place (emit); emptied when the pass has none. */
export async function openQuad<T extends PassJson>(
  ctx: Pick<ServiceContext, 'env'>,
  pass: { id: string; orgId: string },
  json: T,
  scanCode: string | null,
): Promise<T> {
  if (!hasQuadSentinel(json)) return json;
  const text = scanCode === null ? null : await passQuadText(ctx, pass, scanCode);
  return text === null ? stripQuadJson(json) : openQuadJson(json, text);
}

/** A pass's input with the guest sentinel replaced by its guest code, for a surface that renders from the input. */
export async function guestInputOf(
  ctx: Pick<ServiceContext, 'env'>,
  pass: { id: string; orgId: string; personalization: Personalization },
): Promise<Personalization> {
  const input = pass.personalization as unknown as PassJson;
  return (await openGuest(ctx, pass, input)) as unknown as Personalization;
}

/** `guestInputOf`, except a test pass keeps its guest code out: the test inbox stores the result in plain text. */
export async function subjectInputOf(
  ctx: Pick<ServiceContext, 'env'>,
  pass: { id: string; orgId: string; mode: string; personalization: Personalization },
): Promise<Personalization> {
  if (pass.mode !== 'test') return guestInputOf(ctx, pass);
  return stripGuestJson(pass.personalization as unknown as PassJson) as unknown as Personalization;
}

/** `openStored` for a raw stored string. */
export async function openStoredPassJson(
  ctx: Pick<ServiceContext, 'env'>,
  pass: PassRef,
  raw: string | null,
): Promise<PassJson> {
  return openStored(ctx, pass, readStoredPassJson(raw));
}

/** The JSON with the code's place left empty while the stored JSON holds the placeholder; unchanged otherwise. */
export function stripStored<T extends PassJson>(json: T): T {
  const bare = stripQuadJson(stripGuestJson(json));
  return atRest.redact ? (stripScanCode(bare) as T) : bare;
}

/** A stored pass.json with the code's place left empty, for a surface that never shows it. */
export function stripStoredPassJson(raw: string | null): PassJson {
  return stripStored(readStoredPassJson(raw));
}
