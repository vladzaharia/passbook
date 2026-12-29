import { useQuery } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import { formatTime, pluralize } from '../../lib/format.ts';
import { PHONE, useMediaQuery } from '../../lib/media.ts';
import { Buddy } from '../../ui/art/buddy.tsx';
import { Button } from '../../ui/button.tsx';
import { Sheet, SheetContent } from '../../ui/sheet.tsx';
import type { ScanApi } from '../api/scan-api.ts';
import type { Counts, ScanState } from '../machine/types.ts';
import type { QueueView } from '../offline/queue-view.ts';
import { OfflineStatus } from './offline-status.tsx';
import { ScanErrorCard } from './scan-error-card.tsx';
import { Handover, type Scope, shiftCount, shiftYou, Totals } from './shift-parts.tsx';
import { ShiftTray } from './shift-tray.tsx';
import { UnitPermit } from './unit-permit.tsx';

export function ShiftSheet({
  open,
  ending,
  api,
  since,
  sessionTotals = false,
  onClose,
  onEnd,
  pending,
  offline,
  focus,
  counts,
  onEnding,
}: {
  /** The door's count, for the tray's bar. */
  counts?: Counts | null;
  /** The tray's End shift: asks to end (the confirm is this sheet with `ending`). */
  onEnding?: () => void;
  open: boolean;
  ending: boolean;
  /** `queue`: scrolled to the offline queue when it opens (the strip's View). */
  focus?: 'queue';
  api: ScanApi;
  since: number;
  /** A Manager in a session may switch to the whole session's totals. */
  sessionTotals?: boolean;
  onClose: () => void;
  onEnd: () => void;
  pending: number;
  /** The offline mode, the list's age and what is queued; absent in tests that do not care. */
  offline?: {
    state: ScanState['offline'];
    queue: ScanState['queue'];
    onSync: () => void;
    /** What is saved on the device, read through the offline helpers. */
    rows?: () => Promise<QueueView[]>;
    units?: import('../offline/unit-runtime.ts').UnitRuntime | undefined;
  };
}) {
  const [scope, setScope] = useState<Scope>('device');
  const query = useQuery({
    queryKey: ['scan', 'shift', since, scope],
    queryFn: ({ signal }) => api.summary(since, { signal }, scope),
    enabled: open,
    staleTime: 0,
    gcTime: 0,
  });
  const toQueue = useCallback(
    (el: HTMLElement | null) => {
      if (el && focus === 'queue') el.scrollIntoView?.({ block: 'start' });
    },
    [focus],
  );
  const summary = query.data;
  const hero = shiftCount(counts ?? null);
  const timeZone = summary?.timeZone ?? null;
  const phone = useMediaQuery(PHONE);
  const scopeNode = sessionTotals ? (
    <fieldset className="flex gap-2">
      <legend className="sr-only">Totals for</legend>
      {(['device', 'session'] as const).map((value) => (
        <Button
          key={value}
          variant={scope === value ? 'primary' : 'secondary'}
          aria-pressed={scope === value}
          className={phone ? 'min-h-14 pointer-coarse:min-h-14' : ''}
          onClick={() => setScope(value)}
        >
          {value === 'device' ? 'This device' : 'This session'}
        </Button>
      ))}
    </fieldset>
  ) : null;
  const offlineNode = offline ? (
    <div ref={toQueue} className="scroll-mt-4">
      {offline.units && !ending ? (
        <UnitPermit units={offline.units} sync={offline.onSync} syncing={offline.state.syncing} />
      ) : null}
      <OfflineStatus
        offline={offline.state}
        queue={offline.queue}
        {...(timeZone ? { timeZone } : {})}
        {...(offline.rows ? { rows: offline.rows } : {})}
        onSync={offline.onSync}
      />
    </div>
  ) : null;
  const errorNode = query.isError ? (
    <ScanErrorCard slug="back-soon" onRetry={() => query.refetch()} />
  ) : null;
  if (phone && open)
    return (
      <ShiftTray
        ending={ending}
        since={since}
        summary={summary}
        timeZone={timeZone}
        counts={counts ?? null}
        pending={pending}
        scope={scopeNode}
        offline={offlineNode}
        error={errorNode}
        onClose={onClose}
        onEnd={onEnd}
        {...(onEnding ? { onEnding } : {})}
      />
    );
  return (
    <Sheet
      open={open}
      onOpenChange={(value) => {
        if (!value) onClose();
      }}
    >
      <SheetContent title={ending ? 'End shift?' : 'This shift'} className="scan-detail-sheet">
        <div className="flex flex-col gap-5 p-5">
          <Buddy scene="scan" pose="count" size="lg" mood="happy" />
          <p className="text-sm text-fg-muted">Since {formatTime(since, timeZone ?? undefined)}</p>
          {hero ? (
            <section aria-label="This shift" data-testid="shift-count">
              <p className="flex items-baseline gap-2">
                <strong className="text-4xl font-bold tabular-nums">{hero.n}</strong>
                <span className="text-fg-muted">{hero.caption}</span>
              </p>
              {hero.pct !== null ? (
                <div
                  role="img"
                  aria-label={`${hero.pct}%`}
                  className="mt-2 h-2.5 overflow-hidden rounded-full bg-surface-sunken"
                >
                  <i
                    className="block h-full rounded-full bg-accent"
                    style={{ width: `${hero.pct}%` }}
                  />
                </div>
              ) : null}
            </section>
          ) : null}
          {scopeNode}
          {summary ? (
            <p className="font-semibold" data-testid="shift-you">
              {shiftYou(summary)}
            </p>
          ) : null}
          {offlineNode}
          {errorNode}
          {summary ? <Totals summary={summary} timeZone={timeZone} /> : null}
          {ending ? (
            <>
              {summary ? <Handover summary={summary} timeZone={timeZone} /> : null}
              <p className="text-sm">This device stays paired.</p>
              {pending ? (
                <p role="status">
                  {pluralize(pending, 'scan')} {pending === 1 ? 'needs' : 'need'} confirmation. Keep
                  this shift open.
                </p>
              ) : null}
              <Button onClick={onClose}>Keep scanning</Button>
              <Button variant="danger" disabled={pending > 0} onClick={onEnd}>
                End shift
              </Button>
            </>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
