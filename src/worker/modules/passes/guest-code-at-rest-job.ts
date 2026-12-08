import type { PassJson, Personalization } from '../../../passkit/types.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { readSystemValue } from '../settings/repo.ts';
import {
  GUEST_CODE_KIND,
  GUEST_CODE_SENTINEL,
  guestCodeDigest,
  sealGuestCode,
} from './guest-code-seal.ts';
import {
  countUnsealedGuests,
  type GuestConversionPlan,
  hasGuestDigestRow,
  markGuestAtRestDone,
  prepareGuestConversion,
  readGuestPass,
  unsealedGuestPage,
} from './repo-guest-code-at-rest.ts';
import { commitConversions, versionTexts } from './repo-scan-code-at-rest.ts';
import { atRest, redactSecret } from './scan-code-at-rest.ts';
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

const withMark = (text: string, field: string, code: string): string => {
  const input = JSON.parse(text) as Personalization;
  return input[field] === code ? JSON.stringify({ ...input, [field]: GUEST_CODE_SENTINEL }) : text;
};

/** The JSON text with `code` replaced by the mark; as it is when it already holds the mark. */
const redactedJson = (text: string, code: string): string =>
  text.includes(GUEST_CODE_SENTINEL)
    ? text
    : JSON.stringify(redactSecret(GUEST_CODE_KIND, JSON.parse(text) as PassJson, code));

/** The rewrite of one pass, or null when its code or stored texts cannot be rewritten (it stays as it is and is counted). */
async function planOf(ctx: ServiceContext, id: string): Promise<GuestConversionPlan | null> {
  const db = ctx.env.DB;
  const row = await readGuestPass(db, id);
  if (!row) return null;
  const template = await resolveTemplate(ctx, row.orgId, row.templateId, row.templateVersion);
  const field = template.manifest.scan?.roles?.guestCode;
  const code = field ? row.personalization[field] : undefined;
  if (!field || typeof code !== 'string' || code === '') return null;
  const digest = await guestCodeDigest(ctx.env, row.orgId, row.mode, code);
  // Only a code the kiosk lookup already holds is converted: any other value is not a guest code.
  if (!(await hasGuestDigestRow(db, { id, orgId: row.orgId, mode: row.mode }, digest))) {
    logFailed(ctx, row.orgId, id, 'GUEST_CODE_AT_REST_UNREADABLE');
    return null;
  }
  try {
    const versions: GuestConversionPlan['versions'] = [];
    for (const v of await versionTexts(db, id)) {
      const personalization = withMark(v.personalization, field, code);
      const json = v.json === null ? null : redactedJson(v.json, code);
      if (personalization !== v.personalization || json !== v.json)
        versions.push({ version: v.version, personalization, json });
    }
    return {
      passId: id,
      orgId: row.orgId,
      mode: row.mode,
      rowVersion: row.rowVersion,
      version: row.version,
      personalization: JSON.stringify({ ...row.personalization, [field]: GUEST_CODE_SENTINEL }),
      pendingPassJson:
        row.pendingPassJson === null ? null : redactedJson(row.pendingPassJson, code),
      versions,
      seal: await sealGuestCode(ctx.env, code, { passId: id, orgId: row.orgId, digest }),
    };
  } catch {
    logFailed(ctx, row.orgId, id, 'GUEST_CODE_AT_REST_UNREADABLE');
    return null;
  }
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
    return items.length;
  } catch {
    // Retried one at a time below, so one pass cannot hold the others. A grant commits once: each try prepares its own.
  }
  let converted = 0;
  for (const { id, plan } of items) {
    try {
      await commitConversions(db, [prepareGuestConversion(ctx, db, plan)]);
      converted++;
    } catch (error) {
      logFailed(ctx, plan.orgId, id, error);
    }
  }
  return converted;
}

/**
 * Minute: seals the guest code of a pass that still holds it in its input and stored JSON, and puts the
 * mark in its place, in the pass and its versions. Runs only while the redaction switch is on, and
 * finishes by setting `passes.guestCodeAtRestDone` once no such pass remains.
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
  while (seen < MAX_ROWS && ctx.clock.now() - started < MAX_MS) {
    const ids = await unsealedGuestPage(db, after, PAGE);
    if (ids.length === 0) break;
    after = ids[ids.length - 1] as string;
    seen += ids.length;
    const items: { id: string; plan: GuestConversionPlan }[] = [];
    for (const id of ids) {
      try {
        const plan = await planOf(ctx, id);
        if (plan) items.push({ id, plan });
        else skipped++;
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
  const remaining = await countUnsealedGuests(db);
  if (converted + skipped > 0)
    ctx.log.info('passes.guest_code_at_rest', { converted, skipped, remaining });
  if (remaining === 0) await markGuestAtRestDone(ctx, GUEST_AT_REST_DONE);
}
