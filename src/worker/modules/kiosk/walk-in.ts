import type { z } from 'zod';
import { KioskViewSchema, type KioskWalkInSchema } from '../../../shared/contracts/scan-kiosk.ts';
import { featureNotIncluded } from '../../../shared/copy/entitlements.ts';
import { strictEmail } from '../../../shared/email.ts';
import { AppError, FeatureNotIncludedError, NotFoundError } from '../../platform/errors.ts';
import { entitledIn } from '../../platform/feature-guard.ts';
import { withIdempotency } from '../../platform/idempotency.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { createPassIdempotent } from '../passes/create.ts';
import { effectiveApiRelease } from '../passes/create-release.ts';
import { orgRetention } from '../retention/plan.ts';
import type { ScanActor } from '../scan/guard.ts';
import { credentialEpochOfActor } from '../scan/scan-epochs.ts';
import { actFor } from './confirm.ts';
import { cancelAdmitOnAct } from './handles.ts';
import { requireHost } from './hosts.ts';
import { withFloor } from './lookup-floor.ts';
import { kioskSettingsOf, requireSelfCheckIn } from './lookup-gate.ts';
import { orgTemplateIds } from './repo-refs.ts';
import { acceptanceStmts, hasAcceptances, hasWalkInCheckIn } from './repo-walk-in.ts';
import { closeCompleteStmt, insertCheck } from './repo-walk-in-checks.ts';
import { refundWalkIn, reserveWalkIn } from './walk-in-caps.ts';
import { committedWalkInPass } from './walk-in-committed.ts';
import { walkInInput } from './walk-in-pass.ts';
import { issueWalkInHandoff, noticeWalkInHost } from './walk-in-seams.ts';
import { dropSignatures, storeAcceptances } from './walk-in-signatures.ts';
import { checkWalkIn, type WalkInSettings } from './walk-in-validity.ts';

type View = z.infer<typeof KioskViewSchema>;
const HandoffView = KioskViewSchema.shape.handoff.unwrap();
type Body = z.infer<typeof KioskWalkInSchema>;

const SEE_DESK: View = { screen: 'see_desk' };
const OPERATION = 'POST /scan/kiosk/walk-in';

/** What is stored for a replay: the view, plus the pass id so a replay can reissue the handoff. Never a URL, a name or an email: the replay request carries those. */
type Settled = View & { passId?: string };

/** `a•••@d•••.com`: the guest sees which address the pass went to, a bystander learns little. */
export function maskEmail(email: string): string | undefined {
  const [local = '', domain = ''] = email.split('@');
  const tld = domain.slice(domain.lastIndexOf('.') + 1);
  if (!local || !domain || /[\s•]/u.test(local[0] ?? '') || /[\s•]/u.test(domain[0] ?? ''))
    return undefined;
  const suffix = domain.includes('.') && /^[A-Za-z0-9.-]{1,40}$/.test(tld) ? `.${tld}` : '';
  return `${local[0]}•••@${domain[0]}•••${suffix}`;
}

/**
 * Seams for K7. Each runs after the walk-in settled, in its own try/catch, only when the guest was
 * entered; a throw is logged and never changes the answer. K7a's handoff URL is never stored.
 */
export const walkInSeams = {
  /** K7a: issues the guest's handoff for the pass; `replay` when the same key came again. */
  handoff: issueWalkInHandoff,
  /** K7b: tells the picked host the guest arrived (first answer only). */
  hostNotice: noticeWalkInHost,
};

async function runSeam<T>(
  ctx: ServiceContext,
  actor: ScanActor,
  name: 'handoff' | 'hostNotice',
  run: () => Promise<T>,
): Promise<T | null> {
  try {
    return await run();
  } catch (error) {
    ctx.log.error(`kiosk.walk_in.${name}_failed`, {
      orgId: actor.orgId,
      scannerId: actor.scanner?.id ?? '',
      code: name === 'handoff' ? 'KIOSK_HANDOFF_FAILED' : 'KIOSK_HOST_NOTICE_FAILED',
      cause: error instanceof Error ? error.name : 'unknown',
    });
    return null;
  }
}

/** The visited host's first name, read again on every answer so the stored replay holds no name. */
async function hostFirstName(ctx: ServiceContext, actor: ScanActor, hostId: string) {
  try {
    const host = await requireHost(ctx, hostId, actor.orgId, actor.mode);
    return host.displayName.split(/\s+/u)[0]?.slice(0, 24) || null;
  } catch (error) {
    if (error instanceof NotFoundError) return null;
    throw error;
  }
}

/** Days a signature is kept: the kiosk's own, never above the org's visitors retention. */
async function retentionDays(
  ctx: ServiceContext,
  orgId: string,
  kept: number | null,
): Promise<number | null> {
  const pass = (await orgRetention(ctx, orgId, true)).visitors;
  return pass.kind === 'run' ? Math.min(kept ?? pass.days, pass.days) : kept;
}

/** Whether this kiosk may issue this template: the session's list, or any when the kiosk accepts all (K-D17). */
async function templateAllowed(ctx: ServiceContext, actor: ScanActor, id: string) {
  const allowed =
    actor.settings.acceptAllTemplates === true ||
    [...actor.templateIds, ...(actor.entryTemplateIds ?? [])].includes(id);
  return allowed && (await orgTemplateIds(ctx.env.DB, actor.orgId, [id])).has(id);
}

async function walkIn(
  ctx: ServiceContext,
  actor: ScanActor,
  settings: WalkInSettings,
  kept: number | null,
  body: Body,
): Promise<Settled> {
  const scannerId = actor.scanner?.id ?? '';
  const reserved = await reserveWalkIn(ctx, actor.orgId, scannerId);
  if (!reserved) {
    ctx.log.warn('kiosk.walk_in.capped', {
      orgId: actor.orgId,
      scannerId,
      code: 'KIOSK_WALK_IN_CAPPED',
    });
    return SEE_DESK;
  }
  const keys: string[] = [];
  const emails = settings.handoff !== 'qr';
  // Assigned before createPassIdempotent runs, the only call a committed pass can throw from.
  let checked!: Awaited<ReturnType<typeof checkWalkIn>>;
  let hostName!: string | null;
  let rows!: Awaited<ReturnType<typeof storeAcceptances>>;
  let pass: { id: string };
  let thrown = false;
  try {
    checked = await checkWalkIn(ctx, actor, settings, body);
    const release = await effectiveApiRelease(ctx, {
      orgId: actor.orgId,
      templateId: settings.templateId,
      mode: actor.mode,
    });
    hostName = checked.host?.displayName ?? null;
    const input = await walkInInput(
      ctx,
      actor,
      settings.templateId,
      release.version,
      body,
      hostName,
    );
    rows = await storeAcceptances(ctx, actor, scannerId, body, checked.pngs, keys);
    // What this walk-in owes, written before its pass so a pass whose rows never land is found and voided.
    if (rows.length > 0)
      await insertCheck(ctx.env.DB, {
        id: ctx.ids.id(),
        orgId: actor.orgId,
        mode: actor.mode,
        scannerId,
        idempotencyKey: body.idempotencyKey,
        required: rows.length,
        createdAt: ctx.clock.now(),
      });
    pass = await createPassIdempotent(
      ctx,
      {
        orgId: actor.orgId,
        templateId: settings.templateId,
        templateVersion: release.version,
        releaseId: release.id,
        releaseGeneration: release.generation,
        input: input as never,
        holderEmail: checked.email,
        source: 'kiosk',
        mode: actor.mode,
        execution: { kind: 'kiosk', scannerId, credentialEpoch: credentialEpochOfActor(actor) },
        actor: { type: 'scanner', id: scannerId },
        sendEmail: emails,
      },
      body.idempotencyKey,
      { serverResolvedRelease: true },
    );
  } catch (error) {
    const existing = await committedWalkInPass(ctx, actor.orgId, scannerId, body.idempotencyKey);
    if (existing) {
      // The pass committed and a later step threw (the mail enqueue, the detail read): settled, not refused.
      ctx.log.error('kiosk.walk_in.post_create_failed', {
        orgId: actor.orgId,
        scannerId,
        code: 'KIOSK_WALK_IN_POST_CREATE',
        cause: error instanceof Error ? error.name : 'unknown',
      });
      pass = existing;
      thrown = true;
    } else {
      // No pass exists: the slot goes back and the key is released so a retry can run.
      await refundWalkIn(ctx, actor.orgId, scannerId, reserved);
      await dropSignatures(ctx, actor.orgId, scannerId, keys);
      // A plan or overage refusal is the desk's to settle, not a retry for the guest.
      if (error instanceof AppError && error.status === 403 && error.code !== 'KIOSK_ONLY') {
        ctx.log.warn('kiosk.walk_in.refused', { orgId: actor.orgId, scannerId, code: error.code });
        return SEE_DESK;
      }
      throw error;
    }
  }
  // The pass exists (and may be emailed): from here the answer is settled, the slot stays spent.
  try {
    // A re-run for a pass that already has its rows (a throw, a crash) keeps those, drops this run's signatures.
    const stored = await hasAcceptances(ctx.env.DB, actor.orgId, pass.id);
    if (stored) await dropSignatures(ctx, actor.orgId, scannerId, keys);
    const days = await retentionDays(ctx, actor.orgId, kept);
    if (rows.length > 0 && !stored)
      await ctx.env.DB.batch([
        ...acceptanceStmts(
          ctx.env.DB,
          {
            orgId: actor.orgId,
            mode: actor.mode,
            passId: pass.id,
            scannerId,
            key: body.idempotencyKey,
            acceptedAt: ctx.clock.now(),
            retentionDays: days,
          },
          rows,
        ),
        closeCompleteStmt(ctx.env.DB, {
          orgId: actor.orgId,
          scannerId,
          key: body.idempotencyKey,
          passId: pass.id,
          at: ctx.clock.now(),
        }),
      ]);
    // The sweep claimed the check first and refused the rows: no check-in for a pass about to be voided.
    if (rows.length > 0 && !(await hasAcceptances(ctx.env.DB, actor.orgId, pass.id))) {
      await dropSignatures(ctx, actor.orgId, scannerId, keys);
      return SEE_DESK;
    }
    keys.length = 0;
    // Only a failed check-in is the desk's: once it succeeded the guest is in, whatever threw after the pass.
    if (
      !(await actFor(ctx, actor, pass.id, false, 'kiosk_walk_in')) &&
      !(await hasWalkInCheckIn(ctx.env.DB, actor.orgId, pass.id))
    )
      return SEE_DESK;
  } catch (error) {
    ctx.log.error('kiosk.walk_in.post_commit_failed', {
      orgId: actor.orgId,
      scannerId,
      code: 'KIOSK_WALK_IN_POST_COMMIT',
      cause: error instanceof Error ? error.name : 'unknown',
    });
    // The pass stays until the sweep voids it if its check stays open (kiosk.walk_in_void).
    await dropSignatures(ctx, actor.orgId, scannerId, keys);
    return SEE_DESK;
  }
  // A step threw after the pass committed: welcome, with no handoff or host notice (they need `passId`).
  return {
    screen: 'welcome',
    ...(thrown ? {} : { passId: pass.id }),
  };
}

/** A guest with no pass: issue one as the device, store what they accepted, check them in (K-D9, K-D18). */
export function kioskWalkIn(ctx: ServiceContext, actor: ScanActor, body: Body): Promise<View> {
  return withFloor(ctx, async () => {
    await requireSelfCheckIn(ctx, actor);
    if (!(await entitledIn(ctx, actor.orgId, 'scanning.kioskWalkIn', actor.mode)))
      throw new FeatureNotIncludedError(
        'scanning.kioskWalkIn',
        featureNotIncluded('scanning.kioskWalkIn'),
      );
    const settings = kioskSettingsOf(actor);
    const config = settings?.walkIn;
    if (!settings || !config || !settings.entries.walkIn || !actor.scanner) return SEE_DESK;
    await cancelAdmitOnAct(ctx, actor);
    if (!(await templateAllowed(ctx, actor, config.templateId))) return SEE_DESK;
    const done = await withIdempotency(
      ctx,
      {
        orgId: actor.orgId,
        mode: actor.mode,
        principal: `scanner:${actor.scanner.id}`,
        operation: OPERATION,
        key: body.idempotencyKey,
        request: { method: 'POST', path: '/api/v1/scan/kiosk/walk-in', query: '', body },
      },
      async () => ({
        status: 200,
        body: await walkIn(ctx, actor, config, settings.signatureRetentionDays, body),
      }),
    );
    const { passId, ...stored } = done.body as Settled;
    if (stored.screen !== 'welcome') return KioskViewSchema.parse(stored);
    // The guest's own request, replays included, supplies the name and the masked address.
    const masked =
      passId && config.handoff !== 'qr'
        ? maskEmail(strictEmail(body.details.email) ?? '')
        : undefined;
    const host = body.hostId ? await hostFirstName(ctx, actor, body.hostId) : null;
    const view = KioskViewSchema.parse({
      ...stored,
      greet: body.details.firstName,
      ...(host ? { hostName: host } : {}),
      ...(masked ? { maskedEmail: masked } : {}),
    });
    if (!passId) return view;
    const handoff = await runSeam(ctx, actor, 'handoff', async () => {
      const h = await walkInSeams.handoff(ctx, actor, passId, done.replayed);
      return h && HandoffView.parse({ id: h.id, url: h.url, expiresAt: h.expiresAt });
    });
    const notified = done.replayed
      ? null
      : await runSeam(ctx, actor, 'hostNotice', () =>
          walkInSeams.hostNotice(ctx, actor, passId, body.hostId),
        );
    return {
      ...view,
      ...(handoff ? { handoff } : {}),
      ...(typeof notified === 'boolean' ? { hostNotified: notified } : {}),
    };
  });
}
