import type { z } from 'zod';
import type { ComponentStatusSchema } from '../../../shared/contracts/status.ts';
import type { Actor } from '../../platform/context.ts';
import { UnavailableError } from '../../platform/errors.ts';
import { enforceRateLimit } from '../../platform/rate-limit.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditActor, recordAudit } from '../audit/service.ts';
import { platformAdminEmails } from '../identities/repo-provision.ts';

type Draft = Omit<z.infer<typeof ComponentStatusSchema>, 'checkedAt'>;

const DAY = 86_400_000;
const HOUR = 3_600_000;
const SYNC_MINUTE = 23;
const PRODUCERS = ['wallet', 'polaris-binding', 'apple-provisioner'] as const;

/** Mirrors `workers/alerts/src/types.ts`; the Worker's RPC shape stays stable across deploys. */
export interface AlertsHealth {
  recipients: number;
  recipientsSyncedAt: number | null;
  hasAlertTo: boolean;
  hasWebhook: boolean;
  lastErrorCode: string | null;
  lastErrorAt: number | null;
  lastSentAt: number | null;
  producers: { worker: string; lastDay: number }[];
}

export interface AlertsRpc {
  setRecipients(emails: string[]): Promise<void>;
  health(): Promise<AlertsHealth>;
}

// Callers pass any env (tests build partial ones), so the `ALERTS` binding is read structurally.
const bindingOf = (env: object): AlertsRpc | undefined => (env as { ALERTS?: AlertsRpc }).ALERTS;

/** Pushes the platform admins' addresses to the alerts Worker. A missing binding is a no-op. */
export async function syncAlertRecipients(ctx: ServiceContext): Promise<void> {
  const alerts = bindingOf(ctx.env);
  if (!alerts) return;
  try {
    await alerts.setRecipients(await platformAdminEmails(ctx.env.DB));
  } catch {
    // Errors can echo addresses, so only the code is logged.
    ctx.log.error('alerts.sync_failed', { code: 'ALERTS_SYNC_FAILED' });
    throw new UnavailableError('The alerts recipient sync failed.', 'ALERTS_SYNC_FAILED');
  }
}

/** Minute hook that acts once an hour, so the cron triggers stay as they are. A late tick is caught by the list's age. */
export async function hourlyAlertSync(ctx: ServiceContext): Promise<void> {
  const now = ctx.clock.now();
  if (new Date(now).getUTCMinutes() === SYNC_MINUTE) return syncAlertRecipients(ctx);
  const alerts = bindingOf(ctx.env);
  if (!alerts) return;
  let syncedAt: number | null;
  try {
    syncedAt = (await alerts.health()).recipientsSyncedAt;
  } catch {
    return;
  }
  if (syncedAt === null || now - syncedAt > HOUR + 5 * 60_000) await syncAlertRecipients(ctx);
}

export async function checkAlerts(ctx: ServiceContext): Promise<Draft> {
  const base = { id: 'alerts', kind: 'email', label: 'Alerts' } as const;
  const alerts = bindingOf(ctx.env);
  if (!alerts)
    return { ...base, state: 'failing', detail: 'No alerts binding: nothing is mailed.' };
  const now = ctx.clock.now();
  let h: AlertsHealth;
  try {
    h = await alerts.health();
  } catch {
    return { ...base, state: 'failing', detail: 'The alerts Worker does not answer.' };
  }
  const data = {
    recipients: h.recipients,
    lastSentAt: h.lastSentAt,
    lastErrorCode: h.lastErrorCode,
  };
  const failing = (detail: string): Draft => ({ ...base, state: 'failing', detail, data });
  if (h.lastErrorCode && h.lastErrorAt !== null && now - h.lastErrorAt < DAY)
    return failing(`Last delivery failed: ${h.lastErrorCode}.`);
  if (h.recipients === 0 && !h.hasAlertTo)
    return failing('ALERTS_NO_RECIPIENTS: nobody is mailed.');
  const stale = h.recipientsSyncedAt === null || now - h.recipientsSyncedAt > 2 * DAY;
  const quiet = PRODUCERS.filter((p) => {
    const seen = h.producers.find((x) => x.worker === p);
    return !seen || now - seen.lastDay > 2 * DAY;
  });
  const problems = [
    ...(stale ? ['Recipients not synced in 48 hours.'] : []),
    ...(quiet.length ? [`No tail events from ${quiet.join(', ')} in 2 days.`] : []),
  ];
  return problems.length
    ? { ...base, state: 'degraded', detail: problems.join(' '), data }
    : { ...base, state: 'verified', detail: null, data };
}

/** Syncs the recipients, then logs the test code the tail must carry to a mailbox. */
export async function sendTestAlert(ctx: ServiceContext, actor: Actor): Promise<void> {
  if (!bindingOf(ctx.env))
    throw new UnavailableError('No alerts binding: nothing is mailed.', 'ALERTS_UNAVAILABLE');
  if (actor.type === 'user')
    await enforceRateLimit(ctx.env, 'RL_PLATFORM_WRITE', `user:${actor.id}`);
  await syncAlertRecipients(ctx);
  await recordAudit(ctx, {
    ...auditActor(actor),
    action: 'alerts.test',
    targetType: 'alerts',
    targetId: 'test',
  });
  ctx.log.error('alerts.test', { code: 'ALERT_TEST' });
}
