import type { z } from 'zod';
import { KioskViewSchema, type KioskWalkInSchema } from '../../../shared/contracts/scan-kiosk.ts';
import { featureNotIncluded } from '../../../shared/copy/entitlements.ts';
import { AppError, FeatureNotIncludedError } from '../../platform/errors.ts';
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
import { withFloor } from './lookup-floor.ts';
import { kioskSettingsOf, requireSelfCheckIn } from './lookup-gate.ts';
import { orgTemplateIds } from './repo-refs.ts';
import { type AcceptanceInsert, acceptanceStmts } from './repo-walk-in.ts';
import { deleteSignatures, putSignature, type SignatureColumns } from './signature-store.ts';
import { refundWalkIn, reserveWalkIn } from './walk-in-caps.ts';
import { walkInInput } from './walk-in-pass.ts';
import { checkWalkIn, type WalkInSettings } from './walk-in-validity.ts';

type View = z.infer<typeof KioskViewSchema>;
type Body = z.infer<typeof KioskWalkInSchema>;

const SEE_DESK: View = { screen: 'see_desk' };
const OPERATION = 'POST /scan/kiosk/walk-in';

/** `a•••@d•••.com`: the guest sees which address the pass went to, a bystander learns little. */
export function maskEmail(email: string): string | undefined {
  const [local = '', domain = ''] = email.split('@');
  const tld = domain.slice(domain.lastIndexOf('.') + 1);
  if (!local || !domain || /[\s•]/u.test(local[0] ?? '') || /[\s•]/u.test(domain[0] ?? ''))
    return undefined;
  const suffix = domain.includes('.') && /^[A-Za-z0-9.-]{1,40}$/.test(tld) ? `.${tld}` : '';
  return `${local[0]}•••@${domain[0]}•••${suffix}`;
}

/** Seam for K7a: issues the guest's handoff for the pass this walk-in just created. Nothing yet. */
async function issueWalkInHandoff(_ctx: ServiceContext, _actor: ScanActor, _passId: string) {}

/** Seam for K7b: tells the picked host the guest arrived. Nothing yet. */
async function notifyWalkInHost(_ctx: ServiceContext, _actor: ScanActor, _passId: string) {}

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
): Promise<View> {
  const scannerId = actor.scanner?.id ?? '';
  const reserved = await reserveWalkIn(ctx, actor.orgId, scannerId);
  if (!reserved)
    throw new AppError('KIOSK_WALK_IN_CAPPED', 429, 'Too many walk-ins. See the desk.');
  const keys: string[] = [];
  try {
    const checked = await checkWalkIn(ctx, actor, settings, body);
    const release = await effectiveApiRelease(ctx, {
      orgId: actor.orgId,
      templateId: settings.templateId,
      mode: actor.mode,
    });
    const hostName = checked.host?.displayName ?? null;
    const input = await walkInInput(
      ctx,
      actor,
      settings.templateId,
      release.version,
      body,
      hostName,
    );
    const rows: AcceptanceInsert[] = [];
    for (const [i, a] of body.acceptances.entries()) {
      const id = ctx.ids.id();
      const png = checked.pngs[i];
      let signature: SignatureColumns | null = null;
      if (png) {
        try {
          signature = await putSignature(ctx, { orgId: actor.orgId, acceptanceId: id, png });
        } catch (error) {
          ctx.log.error('kiosk.walk_in.signature_store_failed', {
            orgId: actor.orgId,
            scannerId,
            code: 'KIOSK_SIGNATURE_UNAVAILABLE',
          });
          throw new AppError(
            'KIOSK_SIGNATURE_UNAVAILABLE',
            503,
            'Signing is unavailable. Try again or see the desk.',
            { cause: error },
          );
        }
        keys.push(signature.signatureKey);
      }
      rows.push({
        id,
        versionId: a.versionId,
        signerRole: a.signerRole,
        typedName: a.typedName,
        minorName: a.minorName ?? null,
        signature,
      });
    }
    const emails = settings.handoff !== 'qr';
    const pass = await createPassIdempotent(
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
    const days = await retentionDays(ctx, actor.orgId, kept);
    if (rows.length > 0)
      await ctx.env.DB.batch(
        acceptanceStmts(
          ctx.env.DB,
          {
            orgId: actor.orgId,
            mode: actor.mode,
            passId: pass.id,
            scannerId,
            acceptedAt: ctx.clock.now(),
            retentionDays: days,
          },
          rows,
        ),
      );
    keys.length = 0;
    const entered = await actFor(ctx, actor, pass.id, false, 'kiosk_walk_in');
    await issueWalkInHandoff(ctx, actor, pass.id);
    await notifyWalkInHost(ctx, actor, pass.id);
    if (!entered) return SEE_DESK;
    const first = body.details.firstName;
    const masked = emails ? maskEmail(checked.email) : undefined;
    return {
      screen: 'welcome',
      greet: first,
      ...(hostName ? { hostName: hostName.split(/\s+/u)[0]?.slice(0, 24) ?? hostName } : {}),
      ...(masked ? { maskedEmail: masked } : {}),
    };
  } catch (error) {
    await refundWalkIn(ctx, scannerId, reserved);
    if (keys.length > 0)
      await deleteSignatures(ctx, keys).catch((e: unknown) =>
        ctx.log.error('kiosk.walk_in.cleanup_failed', {
          orgId: actor.orgId,
          scannerId,
          code: 'KIOSK_SIGNATURE_CLEANUP',
          cause: e instanceof Error ? e.name : 'unknown',
        }),
      );
    // A plan or overage refusal is the desk's to settle, not a retry for the guest.
    if (error instanceof AppError && error.status === 403 && error.code !== 'KIOSK_ONLY') {
      ctx.log.warn('kiosk.walk_in.refused', { orgId: actor.orgId, scannerId, code: error.code });
      return SEE_DESK;
    }
    throw error;
  }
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
        request: { method: 'POST', path: '/api/v1/scan/kiosk/walk-in', body },
      },
      async () => ({
        status: 200,
        body: await walkIn(ctx, actor, config, settings.signatureRetentionDays, body),
      }),
    );
    return KioskViewSchema.parse(done.body);
  });
}
