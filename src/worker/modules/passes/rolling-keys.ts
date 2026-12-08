import { rollingIssues } from '../../../passkit/template/scan-rolling.ts';
import type { TemplateManifest } from '../../../passkit/types.ts';
import {
  deriveHandle,
  deriveTotpKey,
  handleRef,
  type RollingChannel,
} from '../../../shared/rolling-code.ts';
import {
  credentialAad,
  decryptSecretText,
  derivedHmacKey,
  type Envelope,
  encryptSecret,
  type KekRing,
  macKeyVersion,
} from '../../platform/crypto.ts';
import { BadRequestError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { quadLocator, quadLocRef } from './rolling-quad.ts';

/**
 * Key hierarchy (badge-login D9), `n` = the KEK ring's current version when the seed is made, stored in `key_version`:
 *   KEK_V<n> or MAC_ROOT_V<n> --HKDF('pass-rolling-master.v1')--> master (32 bytes, derived on demand)
 *   master --HMAC(label)--> handle key, TOTP key (per channel), handle_ref key (src/shared/rolling-code.ts)
 * The seed is random per pass, sealed with the KEK ring (AAD = pass|org|kind) and stored as an envelope.
 * A seed is in memory only inside `prepareRollingSeed` (to derive the handle) and `rollingKeyMaterial`
 * (server-side emit); it is never returned, logged, audited or put in an error. Only the per-pass Google (`G`)
 * key may leave the server; the seed, master and handle never do. A new master version re-seeds rows
 * (`passes.rolling_reseed`), since the handle and keys follow the master.
 */
const MASTER_LABEL = 'pass-rolling-master.v1';
const SEED_KIND = 'pass-rolling-seed.v1';
const SEED_BYTES = 32;

/** The master key bytes under root `version`: a new seed uses the ring's current version, a row keeps its own. */
export async function rollingMaster(env: object, version: number): Promise<Uint8Array> {
  const key = await derivedHmacKey(env, MASTER_LABEL, version);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(MASTER_LABEL));
  return new Uint8Array(mac);
}

/** What a new or rotated seed leaves behind: the sealed seed and its lookup reference. No seed, handle or key. */
export interface RollingSeedPlan {
  passId: string;
  orgId: string;
  envelope: Envelope;
  keyVersion: number;
  handleRef: string;
  /** The typed-code locator's reference and key version; null when the caller gave no mode. */
  quadLocRef: string | null;
  quadLocVersion: number | null;
}

/** A fresh seed, sealed. Called for a first enable and for every scan code rotation. */
export async function prepareRollingSeed(
  ctx: ServiceContext,
  ring: KekRing,
  orgId: string,
  passId: string,
  mode?: string,
): Promise<RollingSeedPlan> {
  const seed = ctx.ids.token(SEED_BYTES);
  const master = await rollingMaster(ctx.env, ring.current);
  const handle = await deriveHandle(master, passId, seed);
  const quadLocVersion = macKeyVersion(ctx.env);
  return {
    passId,
    orgId,
    envelope: await encryptSecret(ring, seed, credentialAad(passId, orgId, SEED_KIND)),
    keyVersion: ring.current,
    handleRef: await handleRef(master, handle),
    quadLocRef: mode
      ? await quadLocRef(ctx.env, orgId, mode, await quadLocator(master, handle), quadLocVersion)
      : null,
    quadLocVersion: mode ? quadLocVersion : null,
  };
}

export interface RollingSealed {
  passId: string;
  orgId: string;
  envelope: Envelope;
  keyVersion: number;
}

/** Server-side only: the handle and the channel's TOTP key, for an emitter (BL14, BL15) or a verifier (BL12). */
export async function rollingKeyMaterial(
  env: object,
  ring: KekRing,
  row: RollingSealed,
  channel: RollingChannel,
): Promise<{ handle: string; key: Uint8Array }> {
  const seed = await decryptSecretText(
    ring,
    row.envelope,
    credentialAad(row.passId, row.orgId, SEED_KIND),
  );
  const master = await rollingMaster(env, row.keyVersion);
  return {
    handle: await deriveHandle(master, row.passId, seed),
    key: await deriveTotpKey(master, row.passId, seed, channel),
  };
}

/** Server-side only: the master, seed and handle of a sealed row, to derive the typed live quad. Never returned or logged. */
export async function rollingQuadKeys(
  env: object,
  ring: KekRing,
  row: RollingSealed,
): Promise<{ master: Uint8Array; seed: string; handle: string }> {
  const seed = await decryptSecretText(
    ring,
    row.envelope,
    credentialAad(row.passId, row.orgId, SEED_KIND),
  );
  const master = await rollingMaster(env, row.keyVersion);
  return { master, seed, handle: await deriveHandle(master, row.passId, seed) };
}

/** A template may roll only if it declares `scan.rolling` and its barcode is the scan code (BL13's checks). */
export function assertTemplateRolls(manifest: TemplateManifest): void {
  const rolling: unknown = manifest.scan?.rolling;
  if (rolling === undefined)
    throw new BadRequestError('This template does not roll its code.', 'ROLLING_NOT_CONFIGURED');
  const problems: string[] = [];
  rollingIssues(manifest, rolling, (code) => problems.push(code));
  if (problems.length === 0) return;
  const barcode = problems.includes('SCAN_ROLLING_BARCODE');
  throw new BadRequestError(
    barcode
      ? 'A rolling code needs the scan code as the barcode.'
      : 'The template rolling setting is not valid.',
    barcode ? 'ROLLING_NEEDS_SCAN_CODE' : 'ROLLING_INVALID',
  );
}
