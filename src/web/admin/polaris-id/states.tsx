import type { z } from 'zod';
import type { IdpStatusSchema } from '@/shared/contracts/idp-access.ts';
import { Banner, Button, StateView } from '@/web/ui/index.ts';
import { PAGE_COPY, RUNBOOK } from './copy.ts';

export type Status = z.infer<typeof IdpStatusSchema>;

export type PageState =
  | 'absent'
  | 'unreachable'
  | 'auth'
  | 'paused'
  | 'running'
  | 'attention'
  | 'healthy';

/** The header badge's state, by precedence: absent, unreachable, key refused, paused, running, issues, healthy. */
export function pageStateOf(status: Status, running: boolean): PageState {
  if (!status.connected && status.state === 'absent') return 'absent';
  if (status.state === 'absent') return 'absent';
  if (status.state === 'unreachable') return 'unreachable';
  if (status.state === 'auth') return 'auth';
  if (status.frozen) return 'paused';
  if (running) return 'running';
  if (status.issues.length > 0 || status.setupBlock.length > 0) return 'attention';
  return 'healthy';
}

/** An older binding: Set up is blocked until the next deploy. */
export const isOutdated = (status: Status): boolean =>
  status.setupBlock.includes('binding_outdated') ||
  status.issues.some((i) => i.code === 'binding_outdated');

/** Set up cannot start: nothing to run against, or something stops the whole run. */
export function setupDisabled(status: Status): boolean {
  return (
    status.state !== 'ok' ||
    status.frozen === true ||
    status.setupBlock.length > 0 ||
    isOutdated(status)
  );
}

const link = (href: string, label: string) => (
  <Button asChild size="sm" variant="outline">
    <a href={href} target="_blank" rel="noreferrer">
      {label}
    </a>
  </Button>
);

/** One banner for the state that holds the page back; the tabs below still render from the last ledger. */
export function StateBanner({
  state,
  outdated,
  onRetry,
}: {
  state: PageState;
  outdated: boolean;
  onRetry: () => void;
}) {
  if (state === 'unreachable')
    return (
      <Banner
        tone="reconnect"
        action={
          <Button size="sm" variant="outline" onClick={onRetry}>
            {PAGE_COPY.actions.retry}
          </Button>
        }
      >
        {PAGE_COPY.banner.unreachable}
      </Banner>
    );
  if (state === 'auth')
    return (
      <Banner tone="restricted" action={link(RUNBOOK.rotate, PAGE_COPY.actions.howRotate)}>
        {PAGE_COPY.banner.auth}
      </Banner>
    );
  if (state === 'paused')
    return (
      <Banner tone="read-only" action={link(RUNBOOK.thaw, PAGE_COPY.actions.howResume)}>
        {PAGE_COPY.banner.paused}
      </Banner>
    );
  if (outdated) return <Banner tone="grace">{PAGE_COPY.banner.outdated}</Banner>;
  return null;
}

/** Replaces the tabs while the binding is not deployed. */
export function AbsentState() {
  return (
    <StateView
      size="panel"
      art="plugs"
      title={PAGE_COPY.absent.title}
      action={
        <Button asChild variant="outline">
          <a href={RUNBOOK.turnOn} target="_blank" rel="noreferrer">
            {PAGE_COPY.absent.action}
          </a>
        </Button>
      }
    />
  );
}
