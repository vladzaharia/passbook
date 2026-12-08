import type { Personalization } from '../../../passkit/types.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { GUEST_CODE_SENTINEL } from '../passes/scan-code-at-rest.ts';
import { resolveTemplate } from '../passes/template-resolve.ts';
import { readSystemValue } from '../settings/repo.ts';
import {
  commitConversions,
  dirtyGuestPage,
  type GuestConversionPlan,
  markGuestLegacyDone,
  prepareGuestConversion,
  readGuestPass,
  type VersionTexts,
  versionTexts,
} from './repo-guest-legacy.ts';

/** System setting: set once no pass holds text in a guest field. */
export const GUEST_LEGACY_DONE = 'passes.guestQuadLegacyDone';
const PAGE = 100;
const CHUNK = 25;
const MAX_ROWS = 2000;
const MAX_MS = 20_000;
/** Blanking by value (removing it from other text) applies only to values at least this long. */
const MIN_BY_VALUE = 6;

function logFailed(ctx: ServiceContext, orgId: string | null, passId: string, error: unknown) {
  ctx.log.error('passes.guest_legacy_failed', {
    code:
      typeof error === 'string'
        ? error
        : error instanceof AppError
          ? error.code
          : 'GUEST_LEGACY_FAILED',
    orgId,
    passId,
  });
}

const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function mapStrings(value: unknown, fn: (s: string) => string): unknown {
  if (typeof value === 'string') return fn(value);
  if (Array.isArray(value)) return value.map((v) => mapStrings(v, fn));
  if (value !== null && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, mapStrings(v, fn)]),
    );
  return value;
}

/** A stored JSON with `value` replaced by `to` in its strings, when it is long enough to tell apart. */
function inText(text: string, value: string, to: string): string {
  if (value.length < MIN_BY_VALUE) return text;
  const pattern = new RegExp(escaped(value), 'gi');
  return JSON.stringify(mapStrings(JSON.parse(text), (s) => s.replace(pattern, () => to)));
}

/** The text in a stored input's guest field, or null when it is empty, the mark or not text. */
function plainOf(input: Personalization, field: string): string | null {
  const value = input[field];
  return typeof value === 'string' && value !== '' && value !== GUEST_CODE_SENTINEL ? value : null;
}

/** One stored version rewritten with its own template version's guest field. Null when it holds nothing. */
function scrubVersion(v: VersionTexts, to: (value: string) => string): VersionTexts | null {
  if (v.field === null) return null;
  const input = JSON.parse(v.personalization) as Personalization;
  const value = plainOf(input, v.field);
  if (value === null) return null;
  return {
    version: v.version,
    field: v.field,
    personalization: JSON.stringify({ ...input, [v.field]: to(value) }),
    json: v.json === null ? null : inText(v.json, value, to(value)),
  };
}

/**
 * The rewrite of one pass, undefined when it holds nothing, null when its texts cannot be rewritten. A pass
 * with a live guest row keeps the mark in its own code's place; every other text is emptied.
 */
async function planOf(
  ctx: ServiceContext,
  id: string,
): Promise<GuestConversionPlan | null | undefined> {
  const db = ctx.env.DB;
  const row = await readGuestPass(db, id);
  if (!row) return undefined;
  try {
    const template = await resolveTemplate(ctx, row.orgId, row.templateId, row.templateVersion);
    const field = template.manifest.scan?.roles?.guestCode;
    const code = field ? plainOf(row.personalization, field) : null;
    const to = (value: string) => (row.live && value === code ? GUEST_CODE_SENTINEL : '');
    const versions = (await versionTexts(db, id))
      .map((v) => scrubVersion(v, to))
      .filter((v): v is VersionTexts => v !== null);
    if (code === null && versions.length === 0) return undefined;
    return {
      passId: id,
      orgId: row.orgId,
      mode: row.mode,
      rowVersion: row.rowVersion,
      personalization: JSON.stringify({
        ...row.personalization,
        ...(code === null || !field ? {} : { [field]: to(code) }),
      }),
      pendingPassJson:
        row.pendingPassJson === null || code === null
          ? null
          : inText(row.pendingPassJson, code, to(code)),
      versions,
    };
  } catch {
    logFailed(ctx, row.orgId, id, 'GUEST_LEGACY_UNREADABLE');
    return null;
  }
}

/** Commits a chunk; a chunk that fails is retried one pass at a time. Returns how many passes converted. */
async function commitChunk(ctx: ServiceContext, plans: GuestConversionPlan[]): Promise<number> {
  const db = ctx.env.DB;
  try {
    await commitConversions(
      db,
      plans.map((p) => prepareGuestConversion(ctx, db, p)),
    );
    return plans.length;
  } catch {
    // Retried one at a time below, so one pass cannot hold the others.
  }
  let converted = 0;
  for (const plan of plans) {
    try {
      await commitConversions(db, [prepareGuestConversion(ctx, db, plan)]);
      converted++;
    } catch (error) {
      logFailed(ctx, plan.orgId, plan.passId, error);
    }
  }
  return converted;
}

/**
 * Minute: moves a guest code still held in a pass's input and stored JSON out of them. A pass with a live
 * guest code row gets the mark; the rest are emptied. Sets `passes.guestQuadLegacyDone` only after a full
 * pass that skipped nothing, and the grant's check refuses it while any text remains.
 */
export async function convertGuestLegacy(ctx: ServiceContext): Promise<void> {
  const db = ctx.env.DB;
  if ((await readSystemValue(db, GUEST_LEGACY_DONE)) === true) return;
  const started = ctx.clock.now();
  let after = '';
  let seen = 0;
  let converted = 0;
  let skipped = 0;
  let exhausted = false;
  while (seen < MAX_ROWS && ctx.clock.now() - started < MAX_MS) {
    const ids = await dirtyGuestPage(db, after, PAGE);
    if (ids.length === 0) {
      exhausted = true;
      break;
    }
    after = ids[ids.length - 1] as string;
    seen += ids.length;
    const plans: GuestConversionPlan[] = [];
    for (const id of ids) {
      try {
        const plan = await planOf(ctx, id);
        if (plan) plans.push(plan);
        else if (plan === null) skipped++;
      } catch (error) {
        logFailed(ctx, null, id, error);
        skipped++;
      }
    }
    for (let at = 0; at < plans.length; at += CHUNK) {
      const chunk = plans.slice(at, at + CHUNK);
      const done = await commitChunk(ctx, chunk);
      converted += done;
      skipped += chunk.length - done;
    }
  }
  if (converted + skipped > 0)
    ctx.log.info('passes.guest_legacy', { converted, skipped, exhausted });
  if (exhausted && skipped === 0) await markGuestLegacyDone(ctx, GUEST_LEGACY_DONE);
}
