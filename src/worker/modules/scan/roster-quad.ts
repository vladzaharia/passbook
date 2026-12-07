import { derivedHmacKey } from '../../platform/crypto.ts';
import { toBase64Url, toHex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { quadOfPassRow } from '../quad-codes/pass-quad.ts';
import type { ScanActor } from './actor.ts';
import { liveRows } from './repo-roster-quad.ts';

/** The derived-key label of the per-device offline QuadCode key. Not in ROTATABLE_LABELS: K_dev is derived per roster epoch, so an epoch bump rotates it. It does not feed Q, which printed codes come from. */
export const QUAD_OFFLINE_LABEL = 'quad-offline-v1';

const encoder = new TextEncoder();

/** K_dev: one key per (org, mode, device, roster epoch). A list taken from one device matches nothing on another. */
async function deviceKey(
  ctx: ServiceContext,
  actor: ScanActor,
  rosterEpoch: string,
): Promise<Uint8Array> {
  const root = await derivedHmacKey(ctx.env, QUAD_OFFLINE_LABEL);
  const frame = JSON.stringify([actor.orgId, actor.mode, actor.actorKey, rosterEpoch]);
  return new Uint8Array(await crypto.subtle.sign('HMAC', root, encoder.encode(frame)));
}

/** The 6-hex tag a device matches a typed code against: HMAC(K_dev, canonical Q), truncated. */
async function tagOf(key: CryptoKey, quad: string): Promise<string> {
  const mac = await crypto.subtle.sign('HMAC', key, encoder.encode(quad));
  return toHex(new Uint8Array(mac)).slice(0, 6);
}

export interface RosterQuads {
  /** K_dev, base64url: sent once per page under the roster's signature scope. */
  key: string;
  /** Pass id to its tag. Passes of source pass only: no print, guest or rolling pass. */
  tags: Map<string, string>;
}

/** The device key and the tags of the static passes in a page. Never holds a QuadCode past this call. */
export async function rosterQuads(
  ctx: ServiceContext,
  actor: ScanActor,
  rosterEpoch: string,
  passes: readonly { id: string; scan_code: string | null }[],
): Promise<RosterQuads> {
  const raw = await deviceKey(ctx, actor, rosterEpoch);
  const key = await crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ]);
  const rows = await liveRows(
    ctx.env.DB,
    actor.orgId,
    actor.mode,
    passes.filter((p) => p.scan_code).map((p) => p.id),
  );
  const tags = new Map<string, string>();
  for (const pass of passes) {
    const row = rows.get(pass.id);
    if (!row) continue;
    const quad = await quadOfPassRow(
      ctx,
      { id: pass.id, orgId: actor.orgId, mode: actor.mode, scanCodeDigest: pass.scan_code },
      row,
    );
    if (quad !== null) tags.set(pass.id, await tagOf(key, quad));
  }
  return { key: toBase64Url(raw), tags };
}
