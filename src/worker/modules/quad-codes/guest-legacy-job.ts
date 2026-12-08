import type { Personalization } from '../../../passkit/types.ts';
import type { Mode } from '../../../shared/contracts/common.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { GUEST_CODE_SENTINEL } from '../passes/scan-code-at-rest.ts';
import { isNotFound, resolveTemplate } from '../passes/template-resolve.ts';
import { readSystemValue } from '../settings/repo.ts';
import {
  commitConversions,
  dirtyGuestPage,
  type GuestConversionPlan,
  type GuestLegacyCursor,
  guestFieldsOf,
  markGuestLegacyDone,
  prepareGuestConversion,
  readGuestPass,
  saveGuestLegacyCursor,
  type VersionTexts,
  versionTexts,
} from './repo-guest-legacy.ts';
import { retireUnreadableGuest } from './repo-guest-retire.ts';

/** System setting: set once the job has swept every pass (unreadable ones reported by id). */
export const GUEST_LEGACY_DONE = 'passes.guestQuadLegacyDone';
/** System setting: where the sweep stopped and what it has counted, so a run resumes there. */
export const GUEST_LEGACY_CURSOR = 'passes.guestQuadLegacyCursor';
const PAGE = 100;
const CHUNK = 25;
const MAX_ROWS = 2000;
const MAX_MS = 20_000;
/** Blanking by value (removing it from other text) applies only to values with at least this many letters and digits. */
const MIN_BY_VALUE = 6;
const SAFE_FIELD = /^[^"\\]+$/;
/** Keys of the stored pass JSON that identify the pass or encode its scan code: never rewritten. */
const STRUCTURAL = new Set([
  'barcode',
  'barcodes',
  'serialNumber',
  'authenticationToken',
  'webServiceURL',
  'passTypeIdentifier',
  'teamIdentifier',
]);
const START: GuestLegacyCursor = { after: '', retry: 0 };

const codeOf = (error: unknown) =>
  typeof error === 'string'
    ? error
    : error instanceof AppError
      ? error.code
      : classifyD1Error(error)
        ? `GUEST_LEGACY_D1_${classifyD1Error(error)?.kind.toUpperCase()}`
        : 'GUEST_LEGACY_FAILED';

function logFailed(ctx: ServiceContext, orgId: string | null, passId: string, error: unknown) {
  ctx.log.error('passes.guest_legacy_failed', { code: codeOf(error), orgId, passId });
}

const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function mapStrings(value: unknown, fn: (s: string) => string): unknown {
  if (typeof value === 'string') return fn(value);
  if (Array.isArray(value)) return value.map((v) => mapStrings(v, fn));
  if (value !== null && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [
        k,
        STRUCTURAL.has(k) ? v : mapStrings(v, fn),
      ]),
    );
  return value;
}

/**
 * Matches a code however it was written (any case, with spaces, hyphens or nothing between its letters and
 * digits) as a whole token: not inside a longer run of letters or digits. Null when it has fewer than
 * MIN_BY_VALUE of them (too short to tell apart from other text).
 */
function patternOf(value: string): RegExp | null {
  const significant = [...value].filter((c) => /[\p{L}\p{N}]/u.test(c));
  if (significant.length < MIN_BY_VALUE) return null;
  const body = significant.map(escaped).join('[\\s\\-\\u2010-\\u2015]*');
  return new RegExp(`(?<![\\p{L}\\p{N}])${body}(?![\\p{L}\\p{N}])`, 'giu');
}

/** A stored JSON with `value` replaced by `to` in its strings. */
function inText(text: string, value: string, to: string): string {
  const pattern = patternOf(value);
  if (!pattern) return text;
  return JSON.stringify(mapStrings(JSON.parse(text), (s) => s.replace(pattern, () => to)));
}

/** The text in a stored input's field, or null when it is empty, the mark or not text. */
function plainOf(input: Personalization, field: string): string | null {
  const value = input[field];
  return typeof value === 'string' && value !== '' && value !== GUEST_CODE_SENTINEL ? value : null;
}

interface Found {
  value: string;
  to: string;
}

/** The input with every guest field's text replaced by `to(field, text)`; what it replaced goes to `found`. */
function scrubInput(
  input: Personalization,
  fields: string[],
  to: (field: string, value: string) => string,
  found: Found[],
): Personalization {
  const out = { ...input };
  for (const field of fields) {
    const value = plainOf(out, field);
    if (value === null) continue;
    out[field] = to(field, value);
    found.push({ value, to: out[field] as string });
  }
  return out;
}

const scrubText = (text: string, found: Found[]) =>
  found.reduce((t, f) => inText(t, f.value, f.to), text);

/** A pass whose texts cannot be rewritten. */
interface Unreadable {
  unreadable: true;
  passId: string;
  orgId: string;
  mode: Mode;
}

/**
 * The rewrite of one pass, undefined when it holds nothing, `unreadable` when its texts cannot be rewritten. Every
 * guest field any template version of the pass used is scrubbed (a renamed field leaves text under its old
 * key). A pass with a live guest row keeps the mark in its current field in place of that field's code; every
 * other text is emptied.
 */
async function planOf(
  ctx: ServiceContext,
  id: string,
): Promise<GuestConversionPlan | Unreadable | 'retry' | undefined> {
  const db = ctx.env.DB;
  const row = await readGuestPass(db, id);
  if (!row) return undefined;
  try {
    const template = await resolveTemplate(ctx, row.orgId, row.templateId, row.templateVersion);
    const named = template.manifest.scan?.roles?.guestCode;
    const current = typeof named === 'string' && SAFE_FIELD.test(named) ? named : null;
    const fields = [
      ...new Set([...(current ? [current] : []), ...(await guestFieldsOf(db, row.orgId, id))]),
    ];
    const code = current ? plainOf(row.personalization, current) : null;
    const to = (field: string, value: string) =>
      row.live && field === current && value === code ? GUEST_CODE_SENTINEL : '';
    const found: Found[] = [];
    const personalization = scrubInput(row.personalization, fields, to, found);
    const versions: VersionTexts[] = [];
    for (const v of await versionTexts(db, row.orgId, id)) {
      const own: Found[] = [];
      const input = scrubInput(JSON.parse(v.personalization) as Personalization, fields, to, own);
      if (own.length === 0) continue;
      found.push(...own);
      versions.push({
        version: v.version,
        personalization: JSON.stringify(input),
        json: v.json === null ? null : scrubText(v.json, own),
      });
    }
    if (found.length === 0) return undefined;
    return {
      passId: id,
      orgId: row.orgId,
      mode: row.mode,
      rowVersion: row.rowVersion,
      live: row.live,
      personalization: JSON.stringify(personalization),
      pendingPassJson: row.pendingPassJson === null ? null : scrubText(row.pendingPassJson, found),
      versions,
    };
  } catch (error) {
    // Only a missing template or text that does not parse can never be read; anything else retries.
    if (!isNotFound(error) && !(error instanceof SyntaxError)) {
      logFailed(ctx, row.orgId, id, error);
      return 'retry';
    }
    return { unreadable: true, passId: id, orgId: row.orgId, mode: row.mode };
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
  } catch (error) {
    // Retried one at a time below, so one pass cannot hold the others.
    ctx.log.warn('passes.guest_legacy_chunk_failed', { code: codeOf(error), count: plans.length });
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

const cursorOf = (value: unknown): GuestLegacyCursor => {
  const c = (value ?? {}) as Partial<GuestLegacyCursor>;
  return {
    after: typeof c.after === 'string' ? c.after : '',
    retry: Number(c.retry) || 0,
  };
};

/**
 * Minute: moves a guest code still held in a pass's input and stored JSON out of them. A pass with a live
 * guest code row gets the mark; the rest are emptied. A run resumes where the last stopped. After a sweep
 * with nothing to retry it sets `passes.guestQuadLegacyDone` and reports how many passes could not be read
 * (they stay as they are, visible to ops); a sweep with a failed commit starts over instead.
 */
export async function convertGuestLegacy(ctx: ServiceContext): Promise<void> {
  const db = ctx.env.DB;
  // Not re-checked once set: the field is server-owned (GUEST_CODE_RESERVED) and builds write only the mark.
  if ((await readSystemValue(db, GUEST_LEGACY_DONE)) === true) return;
  const started = ctx.clock.now();
  const state = cursorOf(await readSystemValue(db, GUEST_LEGACY_CURSOR));
  let { after, retry } = state;
  let seen = 0;
  const bad = new Set<string>();
  let converted = 0;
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
        if (plan === 'retry') retry++;
        else if (plan && 'unreadable' in plan) {
          bad.add(id);
          ctx.log.warn('passes.guest_legacy_unreadable_pass', {
            code: 'GUEST_LEGACY_UNREADABLE',
            orgId: plan.orgId,
            passId: id,
          });
          // Its code can no longer be scrubbed, so it stops working instead.
          try {
            await retireUnreadableGuest(ctx, plan);
          } catch (error) {
            logFailed(ctx, plan.orgId, id, error);
            retry++;
          }
        } else if (plan) plans.push(plan);
      } catch (error) {
        logFailed(ctx, null, id, error);
        retry++;
      }
    }
    for (let at = 0; at < plans.length; at += CHUNK) {
      const chunk = plans.slice(at, at + CHUNK);
      const done = await commitChunk(ctx, chunk);
      converted += done;
      retry += chunk.length - done;
    }
  }
  if (converted > 0) ctx.log.info('passes.guest_legacy', { converted, exhausted });
  if (!exhausted) return saveGuestLegacyCursor(ctx, GUEST_LEGACY_CURSOR, { after, retry });
  let unreadable = 0;
  const isUnreadable = async (id: string) => {
    try {
      const plan = bad.has(id) ? null : await planOf(ctx, id);
      if (!bad.has(id) && (!plan || plan === 'retry' || !('unreadable' in plan))) return false;
      unreadable += 1;
      return true;
    } catch (error) {
      logFailed(ctx, null, id, error);
      return false;
    }
  };
  const finished = retry === 0 && (await markGuestLegacyDone(ctx, GUEST_LEGACY_DONE, isUnreadable));
  if (finished && unreadable > 0)
    ctx.log.warn('passes.guest_legacy_unreadable', {
      code: 'GUEST_LEGACY_UNREADABLE',
      count: unreadable,
    });
  if (!finished) await saveGuestLegacyCursor(ctx, GUEST_LEGACY_CURSOR, START);
}
