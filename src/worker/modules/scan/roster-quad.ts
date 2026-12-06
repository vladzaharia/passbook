import type { Mode } from '../../../shared/contracts/common.ts';
import { derivedHmacKey } from '../../platform/crypto.ts';
import { all } from '../../platform/db.ts';
import { AppError } from '../../platform/errors.ts';
import { toBase64Url, toHex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { scanCodeOf } from '../passes/stored-pass-json.ts';
import { quadOf } from '../quad-codes/derive.ts';
import type { ScanActor } from './actor.ts';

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

/** The 32-hex tag a device matches a typed code against: HMAC(K_dev, canonical Q), truncated. */
async function tagOf(key: CryptoKey, quad: string): Promise<string> {
  const mac = await crypto.subtle.sign('HMAC', key, encoder.encode(quad));
  return toHex(new Uint8Array(mac)).slice(0, 32);
}

/** Passes in scope with a live pass-source row. Guest codes are source 'guest' rows, so they never match; rolling passes are left out. */
async function liveRows(
  ctx: ServiceContext,
  orgId: string,
  mode: Mode,
  passIds: readonly string[],
): Promise<Map<string, { gen: number; salt: number; keyVersion: number }>> {
  if (passIds.length === 0) return new Map();
  const rows = await all<{ pass_id: string; gen: number; salt: number; key_version: number }>(
    ctx.env.DB,
    `SELECT q.pass_id, q.gen, q.salt, q.key_version FROM pass_quad_codes q
     WHERE q.org_id = ? AND q.mode = ? AND q.source = 'pass' AND q.retired_at IS NULL
       AND q.pass_id IN (SELECT value FROM json_each(?))
       AND NOT EXISTS (SELECT 1 FROM pass_rolling r WHERE r.pass_id = q.pass_id)`,
    [orgId, mode, JSON.stringify(passIds)],
  );
  return new Map(
    rows.map((r) => [r.pass_id, { gen: r.gen, salt: r.salt, keyVersion: r.key_version }]),
  );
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
    ctx,
    actor.orgId,
    actor.mode,
    passes.filter((p) => p.scan_code).map((p) => p.id),
  );
  const tags = new Map<string, string>();
  for (const pass of passes) {
    const row = rows.get(pass.id);
    if (!row) continue;
    let fullKey: string | null;
    try {
      fullKey = await scanCodeOf(ctx, {
        id: pass.id,
        orgId: actor.orgId,
        scanCode: pass.scan_code,
      });
    } catch (error) {
      if (!(error instanceof AppError) || error.code !== 'SCAN_CODE_SEAL_MISSING') throw error;
      ctx.log.error('quad.code_unavailable', { code: error.code, orgId: actor.orgId });
      continue;
    }
    if (fullKey === null) continue;
    const quad = await quadOf(ctx.env, {
      source: 'pass',
      orgId: actor.orgId,
      mode: actor.mode,
      fullKey,
      ...row,
    });
    tags.set(pass.id, await tagOf(key, quad));
  }
  return { key: toBase64Url(raw), tags };
}
