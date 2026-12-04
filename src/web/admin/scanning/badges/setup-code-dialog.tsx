import { Printer } from 'lucide-react';
import { BADGE_SETUP_COPY } from '@/shared/copy/scan-badges.ts';
import { Buddy, Button, Callout, CopyButton, Dialog, DialogContent } from '@/web/ui/index.ts';
import type { SetupIssue, StaffBadge } from './badge-api.ts';
import { BADGE_ADMIN_COPY as C, orgTime } from './badge-copy.ts';
import { SetupCard, usePrintCard } from './setup-card.tsx';

/**
 * The setup code, shown once from the issuing response. It lives in this component's props only:
 * closing the dialog loses it, and New code issues another.
 */
export function SetupCodeDialog({
  badge,
  issue,
  name,
  org,
  timeZone,
  linked,
  reset = false,
  onClose,
}: {
  badge: StaffBadge;
  issue: SetupIssue;
  name: string;
  org: string;
  timeZone: string;
  /** Opened from a new link: titled "Badge linked". */
  linked: boolean;
  /** Opened from a PIN reset: a missing code means the PIN was cleared, not that one is set. */
  reset?: boolean;
  onClose: () => void;
}) {
  const { setupCode: code, setupExpiresAt } = issue;
  const expires = setupExpiresAt === null ? '' : orgTime(setupExpiresAt, timeZone);
  const test = badge.mode === 'test';
  const print = usePrintCard();
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        size="sm"
        title={linked ? BADGE_SETUP_COPY.linkResultTitle : BADGE_SETUP_COPY.codeTitle}
        crest={<Buddy size="sm" at="end" mood="happy" scene={code ? 'cheer' : 'wave'} />}
        footer={
          <>
            {code ? (
              <Button variant="secondary" iconStart={<Printer aria-hidden />} onClick={print}>
                {BADGE_SETUP_COPY.printCard}
              </Button>
            ) : null}
            <Button onClick={onClose}>{C.done}</Button>
          </>
        }
      >
        {code ? (
          <div className="grid gap-4">
            <div className="grid gap-2">
              <span
                id="bo-code-label"
                className={linked ? 'text-sm font-medium text-fg' : 'sr-only'}
              >
                {BADGE_SETUP_COPY.codeTitle}
              </span>
              <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-surface-sunken px-4 py-3">
                <output
                  aria-labelledby="bo-code-label"
                  className="wl-sheen-once font-mono text-2xl font-semibold tracking-[0.12em] text-fg-strong"
                >
                  {code}
                </output>
                <CopyButton value={code} label={BADGE_SETUP_COPY.copy} />
              </div>
              <p className="flex flex-wrap gap-x-3 text-sm text-fg-muted">
                <span>
                  {BADGE_SETUP_COPY.expires} {expires}
                </span>
                <span className="font-medium text-warning">{C.shownOnce}</span>
              </p>
            </div>
            {test ? <Callout tone="info">{BADGE_SETUP_COPY.testBadge}</Callout> : null}
            <SetupCard
              badgeId={badge.id}
              name={name}
              org={org}
              code={code}
              expires={expires}
              test={test}
            />
          </div>
        ) : (
          <Callout tone="success">{reset ? C.resetNoCode : C.noCodeNeeded}</Callout>
        )}
      </DialogContent>
    </Dialog>
  );
}
