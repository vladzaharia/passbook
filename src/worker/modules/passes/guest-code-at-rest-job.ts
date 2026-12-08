import type { Personalization } from '../../../passkit/types.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { readSystemValue } from '../settings/repo.ts';
import { GUEST_CODE_SENTINEL, guestCodeDigest, sealGuestCode } from './guest-code-seal.ts';
import {
  type GuestConversionPlan,
  hasGuestDigestRow,
  hasGuestSealRow,
  markGuestAtRestDone,
  prepareGuestConversion,
  readGuestPass,
  unsealedGuestPage,
  type VersionTexts,
  versionTexts,
} from './repo-guest-code-at-rest.ts';
import { commitConversions } from './repo-scan-code-at-rest.ts';
import { atRest } from './scan-code-at-rest.ts';
import { resolveTemplate } from './template-resolve.ts';

/** System setting: set once no pass holds a guest code in its input. */
export const GUEST_AT_REST_DONE = 'passes.guestCodeAtRestDone';
const PAGE = 100;
const CHUNK = 25;
const MAX_ROWS = 2000;
const MAX_MS = 20_000;

/** A pass the conversion could not move: it stays as it is, is counted as skipped, and the rest go on. */
function logFailed(ctx: ServiceContext, orgId: string | null, passId: string, error: unknown) {
  ctx.log.error('passes.guest_code_at_rest_failed', {
    code:
      typeof error === 'string'
        ? error
        : error instanceof AppError
          ? error.code
          : 'GUEST_CODE_AT_REST_FAILED',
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

/** A stored JSON with `code` replaced by `to` in its strings, whatever else it holds. */
const replaced = (text: string, code: string, to: string): string => {
  const pattern = new RegExp(escaped(code), 'gi');
  return JSON.stringify(mapStrings(JSON.parse(text), (s) => s.replace(pattern, () => to)));
};

/** Blanking by value (removing it from other text) applies only to values at least this long. */
const MIN_BY_VALUE = 6;
const inText = (text: string, value: string, to: string) =>
  value.length >= MIN_BY_VALUE ? replaced(text, value, to) : text;

/** The plaintext in a stored input's guest field, or null when it is empty, the mark or not text. */
function plainOf(input: Personalization, field: string): string | null {
  const value = input[field];
  return typeof value === 'string' && value !== '' && value !== GUEST_CODE_SENTINEL ? value : null;
}

/**
 * One stored version rewritten: the guest field of its own template version is emptied, field by field, and
 * its JSON loses that value when it is long enough to tell apart (the pass's own code, when sealed, becomes the mark). Null when it holds no plaintext.
 */
function scrubVersion(v: VersionTexts, to: (value: string) => string): VersionTexts | null {
  const field = v.field;
  if (field === null) return null;
  const input = JSON.parse(v.personalization) as Personalization;
  const value = plainOf(input, field);
  if (value === null) return null;
  return {
    version: v.version,
    field,
    personalization: JSON.stringify({ ...input, [field]: to(value) }),
    json: v.json === null ? null : inText(v.json, value, to(value)),
  };
}

/**
 * The rewrite of one pass, undefined when it holds nothing to move, or null when its stored texts cannot be
 * rewritten (it stays as it is and is counted). A code with no digest row is dead: its place is emptied and
 * its digest rows go.
 */
async function planOf(
  ctx: ServiceContext,
  id: string,
): Promise<GuestConversionPlan | null | undefined> {
  const db = ctx.env.DB;
  const row = await readGuestPass(db, id);
  if (!row) return undefined;
  const template = await resolveTemplate(ctx, row.orgId, row.templateId, row.templateVersion);
  const field = template.manifest.scan?.roles?.guestCode;
  try {
    const code = field ? plainOf(row.personalization, field) : null;
    const digest = code ? await guestCodeDigest(ctx.env, row.orgId, row.mode, code) : '';
    const sealed = code !== null && (await hasGuestSealRow(db, id));
    const live =
      code !== null &&
      !sealed &&
      (await hasGuestDigestRow(db, { id, orgId: row.orgId, mode: row.mode }, digest));
    // The pass's own code becomes the mark when it has a seal; every other plaintext is emptied.
    const to = (value: string) => ((live || sealed) && value === code ? GUEST_CODE_SENTINEL : '');
    const versions = (await versionTexts(db, id))
      .map((v) => scrubVersion(v, to))
      .filter((v): v is VersionTexts => v !== null);
    if (code === null && versions.length === 0) return undefined;
    return {
      passId: id,
      orgId: row.orgId,
      mode: row.mode,
      rowVersion: row.rowVersion,
      version: row.version,
      personalization: JSON.stringify({
        ...row.personalization,
        ...(code === null || !field ? {} : { [field]: to(code) }),
      }),
      pendingPassJson:
        row.pendingPassJson === null || code === null
          ? null
          : inText(row.pendingPassJson, code, to(code)),
      versions,
      seal: live
        ? await sealGuestCode(ctx.env, code as string, { passId: id, orgId: row.orgId, digest })
        : null,
      dead: code !== null && !sealed && !live,
    };
  } catch {
    logFailed(ctx, row.orgId, id, 'GUEST_CODE_AT_REST_UNREADABLE');
    return null;
  }
}

/** A code that could not be sealed was emptied: logged once, as the pass leaves the selection. */
function logDead(ctx: ServiceContext, id: string, plan: GuestConversionPlan) {
  if (plan.dead)
    ctx.log.warn('passes.guest_code_emptied', {
      code: 'GUEST_CODE_UNSEALABLE',
      orgId: plan.orgId,
      passId: id,
    });
}

/** Commits a chunk; a chunk that fails is retried one pass at a time. Returns how many passes converted. */
async function commitChunk(
  ctx: ServiceContext,
  items: { id: string; plan: GuestConversionPlan }[],
): Promise<number> {
  const db = ctx.env.DB;
  try {
    await commitConversions(
      db,
      items.map((i) => prepareGuestConversion(ctx, db, i.plan)),
    );
    for (const i of items) logDead(ctx, i.id, i.plan);
    return items.length;
  } catch {
    // Retried one at a time below, so one pass cannot hold the others. A grant commits once: each try prepares its own.
  }
  let converted = 0;
  for (const { id, plan } of items) {
    try {
      await commitConversions(db, [prepareGuestConversion(ctx, db, plan)]);
      converted++;
      logDead(ctx, id, plan);
    } catch (error) {
      logFailed(ctx, plan.orgId, id, error);
    }
  }
  return converted;
}

/**
 * Minute: seals the guest code of a pass that still holds it in its input and stored JSON, and puts the
 * mark in its place, in the pass and its versions. Runs only while the redaction switch is on, and
 * finishes by setting `passes.guestCodeAtRestDone` once a full pass finds none it could not move.
 */
export async function convertGuestCodesAtRest(ctx: ServiceContext): Promise<void> {
  if (!atRest.redact) return;
  const db = ctx.env.DB;
  if ((await readSystemValue(db, GUEST_AT_REST_DONE)) === true) return;
  const started = ctx.clock.now();
  let after = '';
  let seen = 0;
  let converted = 0;
  let skipped = 0;
  let exhausted = false;
  while (seen < MAX_ROWS && ctx.clock.now() - started < MAX_MS) {
    const ids = await unsealedGuestPage(db, after, PAGE);
    if (ids.length === 0) {
      exhausted = true;
      break;
    }
    after = ids[ids.length - 1] as string;
    seen += ids.length;
    const items: { id: string; plan: GuestConversionPlan }[] = [];
    for (const id of ids) {
      try {
        const plan = await planOf(ctx, id);
        if (plan) items.push({ id, plan });
        else if (plan === null) skipped++;
      } catch (error) {
        logFailed(ctx, null, id, error);
        skipped++;
      }
    }
    for (let at = 0; at < items.length; at += CHUNK) {
      const chunk = items.slice(at, at + CHUNK);
      const done = await commitChunk(ctx, chunk);
      converted += done;
      skipped += chunk.length - done;
    }
  }
  if (converted + skipped > 0)
    ctx.log.info('passes.guest_code_at_rest', { converted, skipped, exhausted });
  // The grant's check refuses the finish while any plaintext guest code remains.
  if (exhausted && skipped === 0) await markGuestAtRestDone(ctx, GUEST_AT_REST_DONE);
}
