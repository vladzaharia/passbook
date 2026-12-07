import type { PassJson } from '../../../passkit/types.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { blankMarkedJson, openMarkedJson } from '../kiosk/guest-code-mark.ts';
import { readScanCodeSeal } from './repo-scan-code-seal.ts';
import {
  atRest,
  openPassJson,
  SCAN_CODE_SENTINEL,
  type StoredPassJson,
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
  if (!atRest.redact) return openMarkedJson(ctx.env, pass, stored);
  const opened = code === undefined ? await scanCodeOf(ctx, pass) : code;
  assertCodeForSentinel(stored, opened);
  return openMarkedJson(ctx.env, pass, opened === null ? stored : openPassJson(stored, opened));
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
  return blankMarkedJson(atRest.redact ? (stripScanCode(json) as T) : json);
}

/** A stored pass.json with the code's place left empty, for a surface that never shows it. */
export function stripStoredPassJson(raw: string | null): PassJson {
  return stripStored(readStoredPassJson(raw));
}
