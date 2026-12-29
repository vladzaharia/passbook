import { handleCatalogPublishMove } from '../modules/billing/jobs-catalog-publish.ts';
import { handleBillingClose } from '../modules/billing/jobs-close.ts';
import { handleBillingInbound } from '../modules/billing/jobs-inbound.ts';
import { handleBillingLinkage } from '../modules/billing/jobs-linkage.ts';
import { handleMoneyRetention } from '../modules/billing/jobs-money-retention.ts';
import { handleBillingOutbox } from '../modules/billing/jobs-outbox.ts';
import { handleCapabilityChange } from '../modules/channels/capability.ts';
import { handleEntitlementApply } from '../modules/channels/entitlement-apply.ts';
import { handleAppleBump, handleReplaceCode } from '../modules/channels/jobs.ts';
import { handleConnectionWebhook, handlePassRefresh } from '../modules/connections/jobs.ts';
import { handleDataRequestErase } from '../modules/data-requests/jobs.ts';
import { handleEmailSend, handlePushDeliver } from '../modules/delivery/jobs.ts';
import { handleJoinResend } from '../modules/join/jobs.ts';
import { handleGuestWindow } from '../modules/kiosk/guest-code-jobs.ts';
import { handleKioskHostNotice } from '../modules/kiosk/host-notice.ts';
import { handleKioskLookupBackfill } from '../modules/kiosk/jobs.ts';
import { handleHolderMail } from '../modules/me/jobs.ts';
import { handleMessageRuleCheck } from '../modules/message-rules/jobs.ts';
import { handleLentWindow } from '../modules/nfc/lent-window.ts';
import { handleOperationRun } from '../modules/operations/jobs.ts';
import { handleBoundaryRefresh } from '../modules/passes/event-boundaries.ts';
import { handleRollingReseed } from '../modules/passes/rolling-reseed-job.ts';
import { handleProfileFirstUse, handleProfileRefresh } from '../modules/people/jobs.ts';
import { handleClaimedRotate } from '../modules/prints/claim-rotate.ts';
import { handlePdfDrop } from '../modules/prints/pdf-drop.ts';
import { handleQuadBackfill, handleQuadReset } from '../modules/quad-codes/jobs.ts';
import { handleRetentionNotice } from '../modules/retention/jobs.ts';
import { handleScanRetentionAudit } from '../modules/scan/retention-audit.ts';
import { handleBadgeNoticeTest } from '../modules/scan/staff-badge-notice-job.ts';
import { handleForkUpdate } from '../modules/templates/fork-updates-job.ts';
import { handleCredentialCheck } from '../modules/wallet-providers/account-check-job.ts';
import { handleCredentialMigrate } from '../modules/wallet-providers/credential-migrate-job.ts';
import { handleEnrolmentHold } from '../modules/wallet-providers/enrolment-hold-job.ts';
import { handleGoogleArt } from '../modules/wallet-providers/google-art-job.ts';
import {
  handleGoogleIssuer,
  handleGoogleKeyRotate,
} from '../modules/wallet-providers/google-managed-job.ts';
import { handleGoogleReconcile } from '../modules/wallet-providers/google-reconcile-job.ts';
import { handleUncertainRecheck } from '../modules/wallet-providers/health-job.ts';
import { handleProjectionSystem } from '../modules/wallet-providers/projection-system-job.ts';
import { handleWalletReissue } from '../modules/wallet-providers/wallet-reissue-job.ts';
import { handleWebhookDeliver } from '../modules/webhooks/jobs.ts';
import { handleZapierPlan } from '../modules/zapier/jobs.ts';
import type { ServiceContext } from '../platform/service-context.ts';
import type { Job, JobKind, JobOf } from './types.ts';

export type JobHandler<K extends JobKind> = (job: JobOf<K>, ctx: ServiceContext) => Promise<void>;

/** kind -> handler. The owning module implements the handler; this table is the only router. */
export const JOB_HANDLERS: { [K in JobKind]: JobHandler<K> } = {
  'catalog.publish_move': handleCatalogPublishMove,
  'billing.linkage': handleBillingLinkage,
  'billing.outbox': handleBillingOutbox,
  'billing.close': handleBillingClose,
  'billing.money_retention': handleMoneyRetention,
  'billing.inbound': handleBillingInbound,
  'push.deliver': handlePushDeliver,
  'email.send': handleEmailSend,
  'profile.first_use': handleProfileFirstUse,
  'profile.refresh': handleProfileRefresh,
  'join.resend': handleJoinResend,
  'tags.lent_window': handleLentWindow,
  'kiosk.guest_window': handleGuestWindow,
  'kiosk.lookup_backfill': handleKioskLookupBackfill,
  'scan.retention_audit': handleScanRetentionAudit,
  'kiosk.host_notice': handleKioskHostNotice,
  'passes.rolling_reseed': handleRollingReseed,
  'quad.backfill': handleQuadBackfill,
  'quad.reset': handleQuadReset,
  'message_rule.check': handleMessageRuleCheck,
  'pass.holder_mail': handleHolderMail,
  'badge.notice_test': handleBadgeNoticeTest,
  'retention.notice': handleRetentionNotice,
  'data_request.erase': handleDataRequestErase,
  'pass.refresh': handlePassRefresh,
  'connection.webhook': handleConnectionWebhook,
  'webhook.deliver': handleWebhookDeliver,
  'template.fork_update': handleForkUpdate,
  'wallet.enrolment_hold': handleEnrolmentHold,
  'wallet.credential_migrate': handleCredentialMigrate,
  'wallet.google_issuer': handleGoogleIssuer,
  'wallet.google_key_rotate': handleGoogleKeyRotate,
  'wallet.credential_check': handleCredentialCheck,
  'wallet.uncertain_recheck': handleUncertainRecheck,
  'wallet.google_art': handleGoogleArt,
  'wallet.google_reconcile': handleGoogleReconcile,
  'wallet.reissue': handleWalletReissue,
  'wallet.projection_system': handleProjectionSystem,
  'pass.boundary_refresh': handleBoundaryRefresh,
  'channel.apple_bump': handleAppleBump,
  'channel.capability': handleCapabilityChange,
  'channel.entitlement': handleEntitlementApply,
  'zapier.plan': handleZapierPlan,
  'channel.replace_code': handleReplaceCode,
  // Lazy: the PDF engine (pdf-lib, fonts, scenes) stays out of Worker startup.
  'prints.bulk': async (job, ctx) =>
    (await import('../modules/prints/jobs.ts')).handlePrintsBulk(job, ctx),
  'prints.claimed_rotate': handleClaimedRotate,
  'prints.pdf_drop': handlePdfDrop,
  'operation.run': handleOperationRun,
};

/** Narrows per kind through a switch, so no cast is needed at the dispatch site. */
export function runJob(job: Job, ctx: ServiceContext): Promise<void> {
  switch (job.kind) {
    case 'push.deliver':
      return JOB_HANDLERS[job.kind](job, ctx);
    case 'profile.refresh':
      return JOB_HANDLERS[job.kind](job, ctx);
    case 'profile.first_use':
      return JOB_HANDLERS[job.kind](job, ctx);
    case 'email.send':
      return JOB_HANDLERS[job.kind](job, ctx);
    case 'join.resend':
      return JOB_HANDLERS[job.kind](job, ctx);
    case 'tags.lent_window':
      return JOB_HANDLERS[job.kind](job, ctx);
    case 'kiosk.guest_window':
      return JOB_HANDLERS[job.kind](job, ctx);
    case 'passes.rolling_reseed':
      return JOB_HANDLERS[job.kind](job, ctx);
    case 'quad.backfill':
      return JOB_HANDLERS[job.kind](job, ctx);
    case 'quad.reset':
      return JOB_HANDLERS[job.kind](job, ctx);
    case 'kiosk.lookup_backfill':
      return JOB_HANDLERS[job.kind](job, ctx);
    case 'scan.retention_audit':
      return JOB_HANDLERS[job.kind](job, ctx);
    case 'kiosk.host_notice':
      return JOB_HANDLERS[job.kind](job, ctx);
    case 'message_rule.check':
      return JOB_HANDLERS[job.kind](job, ctx);
    case 'pass.holder_mail':
      return JOB_HANDLERS[job.kind](job, ctx);
    case 'badge.notice_test':
      return JOB_HANDLERS[job.kind](job, ctx);
    case 'retention.notice':
      return JOB_HANDLERS[job.kind](job, ctx);
    case 'data_request.erase':
      return JOB_HANDLERS[job.kind](job, ctx);
    case 'pass.refresh':
      return JOB_HANDLERS[job.kind](job, ctx);
    case 'connection.webhook':
      return JOB_HANDLERS[job.kind](job, ctx);
    case 'webhook.deliver':
      return JOB_HANDLERS[job.kind](job, ctx);
    case 'template.fork_update':
      return JOB_HANDLERS[job.kind](job, ctx);
    case 'wallet.enrolment_hold':
      return JOB_HANDLERS[job.kind](job, ctx);
    case 'wallet.credential_migrate':
      return JOB_HANDLERS[job.kind](job, ctx);
    case 'wallet.google_issuer':
      return JOB_HANDLERS[job.kind](job, ctx);
    case 'wallet.google_key_rotate':
      return JOB_HANDLERS[job.kind](job, ctx);
    case 'wallet.uncertain_recheck':
      return JOB_HANDLERS[job.kind](job, ctx);
    case 'wallet.credential_check':
      return JOB_HANDLERS[job.kind](job, ctx);
    case 'wallet.google_art':
      return JOB_HANDLERS[job.kind](job, ctx);
    case 'wallet.google_reconcile':
      return JOB_HANDLERS[job.kind](job, ctx);
    case 'wallet.reissue':
      return JOB_HANDLERS[job.kind](job, ctx);
    case 'wallet.projection_system':
      return JOB_HANDLERS[job.kind](job, ctx);
    case 'pass.boundary_refresh':
      return JOB_HANDLERS[job.kind](job, ctx);
    case 'channel.apple_bump':
      return JOB_HANDLERS[job.kind](job, ctx);
    case 'channel.capability':
      return JOB_HANDLERS[job.kind](job, ctx);
    case 'channel.entitlement':
      return JOB_HANDLERS[job.kind](job, ctx);
    case 'zapier.plan':
      return JOB_HANDLERS[job.kind](job, ctx);
    case 'channel.replace_code':
      return JOB_HANDLERS[job.kind](job, ctx);
    case 'prints.bulk':
      return JOB_HANDLERS[job.kind](job, ctx);
    case 'catalog.publish_move':
      return JOB_HANDLERS[job.kind](job, ctx);
    case 'billing.linkage':
      return JOB_HANDLERS[job.kind](job, ctx);
    case 'billing.outbox':
      return JOB_HANDLERS[job.kind](job, ctx);
    case 'billing.close':
      return JOB_HANDLERS[job.kind](job, ctx);
    case 'billing.money_retention':
      return JOB_HANDLERS[job.kind](job, ctx);
    case 'billing.inbound':
      return JOB_HANDLERS[job.kind](job, ctx);
    case 'prints.claimed_rotate':
      return JOB_HANDLERS[job.kind](job, ctx);
    case 'prints.pdf_drop':
      return JOB_HANDLERS[job.kind](job, ctx);
    case 'operation.run':
      return JOB_HANDLERS[job.kind](job, ctx);
  }
}
