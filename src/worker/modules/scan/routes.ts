import { z } from 'zod';
import { ScanOutcomeSchema, ScanUndoRequestSchema } from '../../../shared/contracts/scan.ts';
import {
  ScanActRequestSchema,
  type ScanInput,
  ScanResolveRequestSchema,
} from '../../../shared/contracts/scan-act.ts';
import { ScanSessionSchema } from '../../../shared/contracts/scan-session.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { markGuardDone } from '../../platform/request-timing.ts';
import { ownUse } from '../../platform/router-scope.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { registerKioskLookupRoutes } from '../kiosk/routes-lookup.ts';
import { approvalOf } from './approval.ts';
import { deepFreeze } from './freeze.ts';
import { actGroup, undoGroup, withBundle } from './group.ts';
import { scanActorOf } from './guard.ts';
import { retryOnStaleGuard } from './guard-retry.ts';
import { liveReadyId, publishScan } from './live.ts';
import { withParentHint } from './occupancy/parent-hint.ts';
import { ActLevelQuerySchema, outcomeCustomer } from './outcome-customer.ts';
import { withPartyReview } from './party-admission.ts';
import { assertPickAllowed } from './pick-lookup.ts';
import { forcedLiveCodeRefusal, livecodeCaseOf, withLiveCodeFact } from './practice-livecode.ts';
import { practicePrintAliasOf } from './practice-print-alias.ts';
import { resolveOutcome } from './resolve-outcome.ts';
import { actTag, resolveTag } from './resolve-tag.ts';
import { registerScanAcceptedRoutes } from './routes-accepted.ts';
import { registerScanApproverReceiptRoutes } from './routes-approver-receipts.ts';
import { registerScanApproverRoutes } from './routes-approvers.ts';
import { registerScanAssetRoute } from './routes-assets.ts';
import { registerScanBrandingRoute } from './routes-branding.ts';
import { registerScanDeviceRoutes } from './routes-devices.ts';
import { registerScanDraftRoutes } from './routes-draft.ts';
import { registerScanEnrollmentRoutes } from './routes-enrollment.ts';
import { mountScanGuards } from './routes-guards.ts';
import { registerScanHelpRoutes } from './routes-help.ts';
import { registerScanHistoryRoutes } from './routes-history.ts';
import { registerScanIdentifyRoutes } from './routes-identify.ts';
import { registerScanOccupancyRoutes } from './routes-occupancy.ts';
import { registerScanOfflineRoutes } from './routes-offline.ts';
import { registerScanOverrideRoutes } from './routes-override.ts';
import { registerPartyRoutes } from './routes-party-admission.ts';
import { limitScanBodies, registerScanPhotoRoute } from './routes-photo.ts';
import { registerPresentationRoutes } from './routes-presentations.ts';
import { registerProfileCheckRoutes } from './routes-profile-checks.ts';
import { registerProfileDeskRoutes } from './routes-profile-desk.ts';
import { registerScanPushRoutes } from './routes-push.ts';
import { registerScanReadRoutes } from './routes-read.ts';
import { registerScanScreenActRoutes } from './routes-screen-act.ts';
import { registerScanSessionHoursRoutes } from './routes-session-hours.ts';
import { registerScanSessionInfoRoutes } from './routes-session-info.ts';
import { registerScanSignOutRoute } from './routes-sign-out.ts';
import { registerScanStaffRoutes } from './routes-staff-session.ts';
import { registerScanTagRoutes } from './routes-tags.ts';
import { registerScanTrainingRoutes } from './routes-training.ts';
import { registerUnitRoutes } from './routes-unit-allocation.ts';
import { capturingContext } from './scan-capture.ts';
import { cloneObservedScanActor } from './scanning-workspace-observation.ts';
import { buildSession } from './session.ts';
import { personAct } from './step-gestures.ts';

/** A tag read is never a presented credential: customer screens skip it and hub rows carry no tag. */
const liveMethod = (input: ScanInput) => ('tag' in input ? 'manual' : input.method);

export const scanRoutes = createRouter({ bodyLimit: false });
limitScanBodies(scanRoutes);
// Admin scope rides the query on a GET (`?orgId&eventId&templateIds&timeZone`); the guard reads it.
const DayStart = z.object({ dayStart: z.coerce.number().int().nonnegative().optional() });
mountScanGuards(scanRoutes);
ownUse(scanRoutes, async (c, next) => {
  await next();
  if (!c.res.headers.has('cache-control')) c.header('cache-control', 'no-store');
});

register(
  scanRoutes,
  'scan',
  {
    method: 'get',
    path: '/session',
    summary: 'Scanner session',
    query: DayStart.extend({ pending: z.coerce.number().int().nonnegative().optional() }),
    response: ScanSessionSchema,
  },
  async (c) => {
    const { dayStart } = c.req.valid('query');
    const actor = scanActorOf(c);
    const ctx = serviceContext(c);
    const session = await buildSession(ctx, actor, dayStart);
    const auth = c.var.auth;
    if (auth?.kind === 'session' || (auth?.kind === 'scanner' && auth.transport === 'cookie'))
      session.csrfToken = auth.csrfSecret;
    return c.json(session);
  },
);

registerScanStaffRoutes(scanRoutes);
registerScanOccupancyRoutes(scanRoutes);
registerScanSignOutRoute(scanRoutes);
registerScanDraftRoutes(scanRoutes);
registerScanTagRoutes(scanRoutes);
registerScanSessionHoursRoutes(scanRoutes);
registerScanEnrollmentRoutes(scanRoutes);
registerScanOfflineRoutes(scanRoutes);
registerScanBrandingRoute(scanRoutes);
registerScanPhotoRoute(scanRoutes);
registerScanHistoryRoutes(scanRoutes);
registerScanHelpRoutes(scanRoutes);
registerScanScreenActRoutes(scanRoutes);
registerScanOverrideRoutes(scanRoutes);
registerScanApproverReceiptRoutes(scanRoutes);
registerKioskLookupRoutes(scanRoutes);
registerScanDeviceRoutes(scanRoutes);
registerScanApproverRoutes(scanRoutes);
registerScanTrainingRoutes(scanRoutes);
registerUnitRoutes(scanRoutes);
registerPartyRoutes(scanRoutes);
registerProfileCheckRoutes(scanRoutes);
registerProfileDeskRoutes(scanRoutes);
registerPresentationRoutes(scanRoutes);
registerScanPushRoutes(scanRoutes);
registerScanSessionInfoRoutes(scanRoutes);
registerScanAcceptedRoutes(scanRoutes);

register(
  scanRoutes,
  'scan',
  {
    method: 'post',
    path: '/resolve',
    summary: 'Read a code',
    body: ScanResolveRequestSchema,
    response: ScanOutcomeSchema,
  },
  async (c) => {
    const ctx = capturingContext(serviceContext(c)),
      actor = cloneObservedScanActor(scanActorOf(c)),
      req = c.req.valid('json');
    assertPickAllowed(actor, req.input);
    const input = (await practicePrintAliasOf(ctx, actor, req.input, req.scope)) ?? req.input;
    const lc = await livecodeCaseOf(ctx, actor, input, req.scope);
    if (lc?.reason) return c.json(forcedLiveCodeRefusal(lc));
    const evaluation =
      'tag' in input
        ? await resolveTag(ctx, actor, { ...req, input })
        : await resolveOutcome(ctx, actor, { ...req, input });
    const { evaluatedSnapshot, credentialContext } = evaluation;
    const outcome = evaluation.outcome;
    publishScan(
      ctx,
      actor,
      outcome,
      evaluatedSnapshot,
      credentialContext,
      liveMethod(input),
      false,
      'code' in input,
      actor.scanner ? { id: await liveReadyId(actor.scanner.id, req.idempotencyKey) } : {},
    );
    return c.json(
      await withPartyReview(
        ctx,
        actor,
        input,
        'tag' in input ? outcome : withLiveCodeFact(lc, await withBundle(ctx, actor, evaluation)),
        evaluation.tagCheckOnly,
      ),
    );
  },
);

register(
  scanRoutes,
  'scan',
  {
    method: 'post',
    path: '/actions',
    summary: 'Scan and act',
    query: ActLevelQuerySchema,
    body: ScanActRequestSchema,
    response: ScanOutcomeSchema,
  },
  (c) =>
    retryOnStaleGuard(c, async () => {
      // The request and the actor are frozen once, here: nothing below changes either.
      markGuardDone(c, scanActorOf(c).orgId);
      const ctx = capturingContext(serviceContext(c)),
        actor = deepFreeze(cloneObservedScanActor(scanActorOf(c))),
        body = c.req.valid('json'),
        req = deepFreeze({ ...body, ...approvalOf(body.approval, { approveAs: true }) });
      // A bound origin is its own permission: `act` refuses an invalid one, so only a bare pick needs the rule.
      if (!req.origin) assertPickAllowed(actor, req.input);
      const aliased = await practicePrintAliasOf(ctx, actor, req.input, req.scope);
      const input = aliased ?? req.input;
      const lc = await livecodeCaseOf(ctx, actor, input, req.scope);
      if (lc?.reason) return c.json(forcedLiveCodeRefusal(lc));
      const hashCode = aliased && 'code' in req.input ? { hashCode: req.input.code } : {};
      const { outcome, evaluatedSnapshot, credentialContext } =
        'tag' in input
          ? await actTag(ctx, actor, { ...req, input })
          : await actGroup(ctx, actor, { ...req, input, ...hashCode });
      if (!outcome.replay)
        publishScan(
          ctx,
          actor,
          outcome,
          evaluatedSnapshot,
          credentialContext,
          liveMethod(input),
          false,
          'code' in input,
        );
      // The door asks which bundle only for a pass that is in one (read with the pass, no extra trip).
      const shown = evaluatedSnapshot?.inBundle ? { ...outcome, inBundle: true } : outcome;
      const answer = withLiveCodeFact(
        lc,
        await withParentHint(ctx.env.DB, actor.orgId, personAct(c, req, shown)),
      );
      // A staff device with an active customer display draws it from this body (no extra read). The
      // scan is committed: a render that throws is logged and the answer goes out without it.
      let customer: Awaited<ReturnType<typeof outcomeCustomer>>;
      try {
        customer = await outcomeCustomer(
          ctx,
          actor,
          answer,
          liveMethod(input) !== 'manual' || 'code' in input,
          c.req.valid('query').level,
          evaluatedSnapshot,
        );
      } catch (error) {
        ctx.log.error('scan.act_customer_failed', {
          orgId: actor.orgId,
          code: 'SCAN_ACT_CUSTOMER_FAILED',
          error,
        });
      }
      return c.json(customer ? { ...answer, customer } : answer);
    }),
);

registerScanReadRoutes(scanRoutes);
registerScanIdentifyRoutes(scanRoutes);

registerScanAssetRoute(scanRoutes);

register(
  scanRoutes,
  'scan',
  {
    method: 'post',
    path: '/scans/{scanId}/undo',
    summary: 'Undo a check-in',
    params: z.object({ scanId: z.string().min(1).max(64) }),
    body: ScanUndoRequestSchema,
    response: ScanOutcomeSchema,
  },
  async (c) => {
    const ctx = capturingContext(serviceContext(c)),
      actor = deepFreeze(cloneObservedScanActor(scanActorOf(c)));
    const { outcome, evaluatedSnapshot, credentialContext } = await undoGroup(
      ctx,
      actor,
      c.req.valid('param').scanId,
      { ...c.req.valid('json'), ...approvalOf(c.req.valid('json').approval) },
    );
    if (!outcome.replay)
      publishScan(ctx, actor, outcome, evaluatedSnapshot, credentialContext, 'manual', true);
    return c.json(outcome);
  },
);
