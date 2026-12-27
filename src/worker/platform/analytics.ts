import type { AppEnv } from './env.ts';
import { createLogger, type Logger } from './log.ts';

const fallbackLog = createLogger({ component: 'analytics' });

export type EventName =
  | 'profile.rollout'
  | 'pass.issued'
  | 'pass.updated'
  | 'pass.downloaded'
  | 'pass.registered'
  | 'pass.unregistered'
  | 'push.result'
  | 'email.result'
  // A pass or bundle mail skipped for a suppressed recipient; outcome is the scope (org or platform).
  | 'email.suppressed'
  | 'sync.run'
  | 'refresh.requested'
  | 'auth.sign_in'
  | 'scan.result'
  // A native shell's crash report; outcome is the kind, no device or person.
  | 'scan.app_crash'
  | 'join.refused'
  // One per org API-key request under /api/v1; the api_calls meter counts the Live ones.
  | 'api.call'
  | 'tag.sun_failed'
  | 'tag.sun_limited'
  // An identity move whose replacement registered 7 days ago on a device that never armed the old pass's void.
  | 'move.unarmed'
  // The developer quickstart (PX13): one event per step, orgId only. `dev.fail` carries the problem code as its outcome.
  | 'dev.view'
  | 'dev.sandbox'
  | 'dev.run'
  | 'dev.live'
  | 'dev.change'
  | 'dev.home'
  | 'dev.fail'
  | 'dev.ttfp'
  // Console tour status changes; outcome is the tour id, value the step, no person.
  | 'tour.started'
  | 'tour.finished'
  | 'tour.dismissed'
  // Rehearsal lessons: outcome is the lesson id, value the chapter or a count, no person.
  | 'lesson.started'
  | 'lesson.chapter_done'
  | 'lesson.finished'
  | 'lesson.kit'
  | 'lesson.discarded';

export interface AnalyticsEvent {
  event: EventName;
  orgId?: string | null;
  templateId?: string | null;
  identityId?: string | null;
  outcome?: string;
  /** The pass's mode; metrics split on it. Default live. */
  mode?: 'live' | 'test';
  /** Numeric payload, e.g. duration in ms or a count. */
  value?: number;
}

/**
 * Writes one data point; never throws and never blocks the request. A failed write (for example
 * past the 250 data point per invocation limit) logs `analytics.write_failed` with code AE_WRITE.
 */
export function writeEvent(
  env: Pick<AppEnv, 'EVENTS'>,
  event: AnalyticsEvent,
  log: Logger = fallbackLog,
): void {
  try {
    env.EVENTS?.writeDataPoint({
      indexes: [event.orgId ?? 'platform'],
      blobs: [
        event.event,
        event.orgId ?? '',
        event.templateId ?? '',
        event.identityId ?? '',
        event.outcome ?? 'ok',
        event.mode ?? 'live',
      ],
      doubles: [event.value ?? 1],
    });
  } catch (error) {
    log.warn('analytics.write_failed', { code: 'AE_WRITE', name: event.event, error });
  }
}
