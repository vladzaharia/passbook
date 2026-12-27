import { dailyAccessRequests } from '../modules/access-requests/retention.ts';
import { dailyApple } from '../modules/apple/jobs.ts';
import { sweepAssistantBudget } from '../modules/assistant/budget.ts';
import { dailyAssistantRetention } from '../modules/assistant/retention.ts';
import { sweepStuckRuns } from '../modules/assistant/stuck-sweep.ts';
import { minuteAudit } from '../modules/audit/jobs.ts';
import { sweepBreakglassEpoch } from '../modules/auth/breakglass-live.ts';
import { dailyAuth } from '../modules/auth/jobs.ts';
import { startDueHolds } from '../modules/billing/catalog-hold-due.ts';
import { billingTick } from '../modules/billing/jobs-close.ts';
import { inboundRetention, sweepInbound } from '../modules/billing/jobs-inbound.ts';
import { dailyMoneyRetention } from '../modules/billing/jobs-money-retention.ts';
import { sweepOutbox } from '../modules/billing/jobs-outbox.ts';
import { overageTick } from '../modules/billing/overage.ts';
import { projectDueOrgs } from '../modules/billing/projection.ts';
import { failStuckBroadcasts, startDueBroadcasts } from '../modules/broadcasts/start.ts';
import { dailyChannels, sweepChannelApply } from '../modules/channels/apply-start.ts';
import { sweepEntitlementJournal } from '../modules/channels/entitlement-sweep.ts';
import { renewDueHooks } from '../modules/connections/hooks.ts';
import { dailyConnections, reconcileConnections } from '../modules/connections/jobs.ts';
import { refreshOAuthTokens } from '../modules/connections/oauth-refresh-job.ts';
import { sweepErasures } from '../modules/data-requests/jobs.ts';
import { dailyDelivery, sweepDelivery } from '../modules/delivery/jobs.ts';
import { dailyDeveloperSandbox } from '../modules/developer/jobs.ts';
import { minutelyRequestLogPurge } from '../modules/developer/request-log-jobs.ts';
import { dailyEvents } from '../modules/events/jobs.ts';
import { resumeVerifiedHolderAttachments } from '../modules/holders/transfer-jobs.ts';
import {
  dailyApnsProbe,
  dailyIdentities,
  dailyProvisionerBeat,
} from '../modules/identities/jobs.ts';
import { dailyRotationPlan } from '../modules/identities/rotation-plan.ts';
import { drainIdp, reconcileIdp } from '../modules/idp/jobs.ts';
import { dailyScimTokens } from '../modules/idp/scim-tokens.ts';
import { dailyJoin } from '../modules/join/jobs.ts';
import { resealEnvelopes } from '../modules/keys/reseal.ts';
import { rewrapEnvelopes } from '../modules/keys/rewrap.ts';
import { sweepGuestCodes } from '../modules/kiosk/guest-code-jobs.ts';
import { sweepKioskOffline } from '../modules/kiosk/offline-sweep.ts';
import { sweepSignatures } from '../modules/kiosk/signature-retention.ts';
import { sweepUnacceptedWalkIns } from '../modules/kiosk/walk-in-void.ts';
import { dailyMessageRules } from '../modules/message-rules/jobs.ts';
import { tickMessageRules } from '../modules/message-rules/tick.ts';
import { expireBindings } from '../modules/nfc/expiry.ts';
import { sweepStalledOperations } from '../modules/operations/stalls.ts';
import { sweepOperations } from '../modules/operations/sweep.ts';
import { dailyOrgLifecycle } from '../modules/org-lifecycle/jobs.ts';
import { checkOrgSsoDomains } from '../modules/org-sso/jobs.ts';
import { sweepBrandingGc } from '../modules/orgs/branding-gc.ts';
import { expireEntitlementOverrides } from '../modules/orgs/entitlement-expiry.ts';
import { sweepBulkRuns } from '../modules/passes/bulk-run.ts';
import { resumePendingCredentialTransfers } from '../modules/passes/credential-transfer-resume.ts';
import { claimBoundaries } from '../modules/passes/event-boundaries.ts';
import { sweepIdentityMoves } from '../modules/passes/identity-move-sweep.ts';
import { dailyImports } from '../modules/passes/import-retention.ts';
import { sweepStuckImports } from '../modules/passes/import-sweep.ts';
import { dailyPasses } from '../modules/passes/jobs.ts';
import { sweepPassObjects } from '../modules/passes/orphan-gc.ts';
import { refreshRollingApple } from '../modules/passes/rolling-refresh.ts';
import { startRollingReseed } from '../modules/passes/rolling-reseed-job.ts';
import { convertScanCodesAtRest } from '../modules/passes/scan-code-at-rest-job.ts';
import { reissueStalePasses } from '../modules/passes/stale-reissue.ts';
import { remacCapabilityTokens } from '../modules/passes/token-remac.ts';
import { sweepTransferAssetGc } from '../modules/passes/transfer-asset-gc.ts';
import { recoverProjections } from '../modules/people/deliveries.ts';
import { reconcilePeople, recoverProfileFirstUse } from '../modules/people/jobs.ts';
import { purgeClaimGrants } from '../modules/prints/claims.ts';
import { sweepPrintPdfs } from '../modules/prints/pdf-sweep.ts';
import { convertGuestLegacy } from '../modules/quad-codes/guest-legacy-job.ts';
import { resumeStaleQuadResets } from '../modules/quad-codes/resume-cron.ts';
import { startQuadBackfill } from '../modules/quad-codes/start.ts';
import { dailyGuestPasses } from '../modules/retention/guest-passes.ts';
import { dailyPhotos, dailyReceipts } from '../modules/retention/jobs.ts';
import { dailyReceiptLockProbe } from '../modules/retention/receipt-lock-probe.ts';
import { dailySandbox, sweepSandboxForwards } from '../modules/sandbox/jobs.ts';
import { sweepHelp } from '../modules/scan/help-expire.ts';
import { backfillScanLookups, dailyScans, reconcileScans } from '../modules/scan/jobs.ts';
import { minuteScanRetention } from '../modules/scan/jobs-epochs.ts';
import { autoTapOut } from '../modules/scan/occupancy/jobs.ts';
import { dailyRetentionAudit } from '../modules/scan/retention-audit.ts';
import { sweepSessionHours } from '../modules/scan/session-hours-job.ts';
import { hourlyAlertSync } from '../modules/status/alerts.ts';
import { recordCronRun } from '../modules/status/cron.ts';
import {
  failureCode,
  type HookOutcome,
  recordHookOutcomes,
} from '../modules/status/hook-health.ts';
import { pruneDlqOutcomes } from '../modules/status/repo-hooks.ts';
import { sweepForkOrphans } from '../modules/templates/fork-updates-gc.ts';
import { planForkUpdates } from '../modules/templates/fork-updates-plan.ts';
import { syncBakedOnDeploy } from '../modules/templates/jobs.ts';
import { usagePeriods } from '../modules/usage/jobs-periods.ts';
import { dailyCloseSpans } from '../modules/usage/jobs-spans.ts';
import { usageTick } from '../modules/usage/jobs-tick.ts';
import { enqueueCredentialChecks } from '../modules/wallet-providers/account-check.ts';
import { sweepDefaultEnrolments } from '../modules/wallet-providers/enrolment-default.ts';
import { syncGoogleClassReviews } from '../modules/wallet-providers/google-review-sync.ts';
import { sweepStrandedRevokes } from '../modules/wallet-providers/revoke-retry.ts';
import { dailyGoogleKeys } from '../modules/wallet-providers/sa-key-inventory.ts';
import { drainWalletProviderSync } from '../modules/wallet-providers/sync.ts';
import { dailyWebhooks, sweepWebhooks } from '../modules/webhooks/jobs.ts';
import { endUnclaimedCliTokens } from '../modules/workbench/cli-revoke.ts';
import { cronDevicePasses } from '../modules/workbench/device-pass-sync.ts';
import { sweepLeakedGrants } from '../platform/authority.ts';
import type { AppEnv } from '../platform/env.ts';
import { sweepIdempotency } from '../platform/idempotency.ts';
import { purgeRetiredIds } from '../platform/retired-ids.ts';
import { createJobContext, type ServiceContext } from '../platform/service-context.ts';
import { CRON_QUERY_BUDGET, countQueries } from './query-counter.ts';

export type CronHook = (ctx: ServiceContext) => Promise<void>;

export const MINUTE_CRON = '* * * * *';
export const DAILY_CRON = '17 3 * * *';

/** Hooks run independently; one failing never blocks the others. Daily hooks share a query budget. */
export const CRON_HOOKS: Record<string, { name: string; run: CronHook }[]> = {
  [MINUTE_CRON]: [
    { name: 'delivery.sweep', run: sweepDelivery },
    { name: 'webhooks.sweep', run: sweepWebhooks },
    { name: 'quad_codes.resume_resets', run: resumeStaleQuadResets },
    { name: 'sandbox.forwards', run: sweepSandboxForwards },
    { name: 'device_passes.sweep', run: cronDevicePasses },
    { name: 'connections.schedule', run: reconcileConnections },
    { name: 'connections.oauth_refresh', run: refreshOAuthTokens },
    { name: 'connections.hooks_renew', run: renewDueHooks },
    { name: 'templates.sync', run: syncBakedOnDeploy },
    { name: 'templates.fork_updates', run: (ctx) => planForkUpdates(ctx) },
    { name: 'passes.stale_reissue', run: reissueStalePasses },
    { name: 'passes.event_boundaries', run: claimBoundaries },
    { name: 'broadcasts.start', run: startDueBroadcasts },
    { name: 'broadcasts.stuck', run: failStuckBroadcasts },
    { name: 'channels.apply_sweep', run: sweepChannelApply },
    { name: 'entitlements.override_expiry', run: expireEntitlementOverrides },
    { name: 'entitlements.journal_sweep', run: sweepEntitlementJournal },
    { name: 'billing.project_due', run: projectDueOrgs },
    { name: 'billing.catalog_hold_due', run: startDueHolds },
    { name: 'billing.overage', run: overageTick },
    { name: 'billing.tick', run: billingTick },
    { name: 'billing.outbox_sweep', run: sweepOutbox },
    { name: 'billing.inbound_sweep', run: sweepInbound },
    { name: 'message_rules.tick', run: tickMessageRules },
    { name: 'scan.reconcile', run: reconcileScans },
    { name: 'passes.scan_code_at_rest', run: convertScanCodesAtRest },
    { name: 'passes.guest_legacy', run: convertGuestLegacy },
    { name: 'scan.backfill', run: backfillScanLookups },
    { name: 'people.reconcile', run: reconcilePeople },
    { name: 'people.first_use', run: recoverProfileFirstUse },
    { name: 'people.projections', run: recoverProjections },
    { name: 'quad.backfill_start', run: startQuadBackfill },
    { name: 'scan.occupancy', run: autoTapOut },
    { name: 'scan.session_hours', run: sweepSessionHours },
    { name: 'scan.help_expiry', run: sweepHelp },
    { name: 'kiosk.offline', run: sweepKioskOffline },
    { name: 'kiosk.walk_in_void', run: sweepUnacceptedWalkIns },
    { name: 'scan.retention', run: minuteScanRetention },
    { name: 'audit.retention', run: minuteAudit },
    { name: 'data_requests.erase_sweep', run: sweepErasures },
    { name: 'tokens.remac', run: remacCapabilityTokens },
    { name: 'keys.rewrap', run: rewrapEnvelopes },
    { name: 'keys.reseal', run: resealEnvelopes },
    { name: 'passes.rolling_reseed', run: startRollingReseed },
    { name: 'passes.rolling_refresh', run: refreshRollingApple },
    { name: 'wallet.sync', run: drainWalletProviderSync },
    { name: 'wallet.enrolment_default', run: sweepDefaultEnrolments },
    { name: 'wallet.google_review', run: syncGoogleClassReviews },
    { name: 'wallet.revoke_retry', run: sweepStrandedRevokes },
    {
      name: 'passes.credential_transfers',
      run: async (ctx) => {
        await resumePendingCredentialTransfers(ctx);
        await resumeVerifiedHolderAttachments(ctx);
      },
    },
    { name: 'passes.transfer_asset_gc', run: sweepTransferAssetGc },
    { name: 'passes.import_stuck', run: sweepStuckImports },
    { name: 'passes.bulk_run_stuck', run: sweepBulkRuns },
    { name: 'passes.identity_moves', run: sweepIdentityMoves },
    { name: 'operations.stalls', run: sweepStalledOperations },
    { name: 'developer.request_log_purge', run: minutelyRequestLogPurge },
    { name: 'nfc.binding_expiry', run: async (ctx) => void (await expireBindings(ctx)) },
    { name: 'idp.drain', run: drainIdp },
    { name: 'auth.breakglass_epoch', run: sweepBreakglassEpoch },
    { name: 'usage.periods', run: usagePeriods },
    { name: 'ai.budget', run: sweepAssistantBudget },
    { name: 'ai.stuck_runs', run: sweepStuckRuns },
    { name: 'usage.tick', run: usageTick },
    { name: 'alerts.recipients', run: hourlyAlertSync },
    { name: 'org_sso.domains', run: checkOrgSsoDomains },
  ],
  [DAILY_CRON]: [
    // First, so the query budget never skips the alert that the door-count audit stopped.
    { name: 'scan.retention_audit', run: dailyRetentionAudit },
    {
      name: 'billing.linkage',
      run: async (ctx) => void (await ctx.env.JOBS.send({ kind: 'billing.linkage' })),
    },
    { name: 'billing.inbound_retention', run: inboundRetention },
    { name: 'billing.money_retention', run: dailyMoneyRetention },
    { name: 'ai.retention', run: dailyAssistantRetention },
    { name: 'access_requests.retention', run: dailyAccessRequests },
    { name: 'authority.sweep', run: async (ctx) => void (await sweepLeakedGrants(ctx)) },
    { name: 'cli.unclaimed_tokens', run: async (ctx) => void (await endUnclaimedCliTokens(ctx)) },
    { name: 'authority.retired_ids', run: async (ctx) => void (await purgeRetiredIds(ctx)) },
    { name: 'passes.retention', run: dailyPasses },
    { name: 'passes.object_gc', run: (ctx) => sweepPassObjects(ctx) },
    { name: 'idempotency.sweep', run: sweepIdempotency },
    { name: 'operations.sweep', run: sweepOperations },
    { name: 'prints.pdf_sweep', run: sweepPrintPdfs },
    { name: 'prints.claim_grants', run: purgeClaimGrants },
    { name: 'passes.import_retention', run: dailyImports },
    { name: 'connections.retention', run: dailyConnections },
    { name: 'delivery.retention', run: dailyDelivery },
    { name: 'auth.retention', run: dailyAuth },
    { name: 'events.retention', run: dailyEvents },
    { name: 'dlq.retention', run: async (ctx) => pruneDlqOutcomes(ctx.env.DB, ctx.clock.now()) },
    { name: 'apple.retention', run: dailyApple },
    { name: 'identities.expiry', run: dailyIdentities },
    { name: 'identities.provisioner_beat', run: dailyProvisionerBeat },
    { name: 'identities.apns_probe', run: dailyApnsProbe },
    { name: 'identities.rotation_plan', run: dailyRotationPlan },
    { name: 'wallet.google_keys', run: dailyGoogleKeys },
    { name: 'wallet.credential_checks', run: enqueueCredentialChecks },
    { name: 'scan.purge', run: dailyScans },
    { name: 'join.retention', run: dailyJoin },
    { name: 'channels.retention', run: dailyChannels },
    { name: 'orgs.branding_gc', run: sweepBrandingGc },
    { name: 'webhooks.retention', run: dailyWebhooks },
    { name: 'templates.fork_orphans', run: sweepForkOrphans },
    { name: 'message_rules.retention', run: dailyMessageRules },
    { name: 'photos.retention', run: dailyPhotos },
    { name: 'retention.receipt_lock', run: dailyReceiptLockProbe },
    { name: 'org_lifecycle.sweep', run: dailyOrgLifecycle },
    { name: 'developer.idle_close', run: dailyDeveloperSandbox },
    { name: 'idp.reconcile', run: reconcileIdp },
    { name: 'idp.scim_tokens', run: dailyScimTokens },
    { name: 'retention.receipts', run: dailyReceipts },
    { name: 'usage.close_spans', run: dailyCloseSpans },
    // Near the end: it spends what the other daily hooks left of the query budget.
    { name: 'retention.guest_passes', run: dailyGuestPasses },
    { name: 'kiosk.guest_codes', run: sweepGuestCodes },
    { name: 'kiosk.signature_retention', run: sweepSignatures },
    // Last: a backlog of test data must never starve the checks above.
    { name: 'sandbox.purge', run: dailySandbox },
  ],
};

export async function handleScheduled(
  controller: ScheduledController,
  env: AppEnv,
  ctx: ExecutionContext,
): Promise<void> {
  const hooks = CRON_HOOKS[controller.cron] ?? [];
  const base = createJobContext(env, 'cron', { ctx, base: { cron: controller.cron } });
  const hookCtx = (env: AppEnv, hook: string, queries?: () => number) =>
    createJobContext(env, 'cron', {
      ctx,
      base: { cron: controller.cron, hook },
      ...(queries ? { queries } : {}),
    });
  const failed = (hook: string, error: unknown) =>
    base.log.error('cron.hook_failed', { hook, code: 'CRON_HOOK_FAILED', error });
  const outcomes: HookOutcome[] = [];
  if (controller.cron === DAILY_CRON) {
    // Sequential under one query budget: a hook that would start past it is skipped until tomorrow.
    const counter = countQueries(env);
    for (const hook of hooks) {
      if (counter.count() >= CRON_QUERY_BUDGET) {
        base.log.warn('cron.budget_skipped', {
          hook: hook.name,
          code: 'CRON_BUDGET',
          queries: counter.count(),
        });
        continue;
      }
      try {
        await hook.run({ ...hookCtx(counter.env, hook.name, counter.count), spent: counter.count });
        outcomes.push({ hook: hook.name, failure: null });
      } catch (error) {
        outcomes.push({ hook: hook.name, failure: failureCode(error, 'CRON_HOOK_FAILED') });
        failed(hook.name, error);
      }
    }
  } else {
    // Transfer finalization must observe retirements accepted by this minute's wallet sync.
    // All other minute hooks remain independent, including when wallet sync fails.
    let walletSync: Promise<void> | undefined;
    const results = await Promise.allSettled(
      hooks.map((hook) => {
        const run = async () => {
          if (hook.name === 'passes.credential_transfers' && walletSync) {
            await walletSync.catch(() => {});
          }
          await hook.run(hookCtx(env, hook.name));
        };
        const result = run();
        if (hook.name === 'wallet.sync') walletSync = result;
        return result;
      }),
    );
    results.forEach((result, i) => {
      const hook = hooks[i]?.name ?? 'unknown';
      if (result.status === 'rejected') failed(hook, result.reason);
      outcomes.push({
        hook,
        failure:
          result.status === 'rejected' ? failureCode(result.reason, 'CRON_HOOK_FAILED') : null,
      });
    });
  }
  await recordHookOutcomes(base, controller.cron === DAILY_CRON ? 'daily' : 'minute', outcomes);
  if (controller.cron === MINUTE_CRON) {
    try {
      await recordCronRun(base, 'minute');
    } catch (error) {
      base.log.error('cron.record_failed', { code: 'CRON_RECORD_FAILED', error });
    }
  }
}
