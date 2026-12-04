import { Link } from '@tanstack/react-router';
import { useId } from 'react';
import { readBarcode } from '@/shared/designer-ops/apply-more.ts';
import {
  ROLLING_INTERVALS,
  type RollingInterval,
  rollingInterval,
} from '@/shared/designer-ops/apply-scan-rolling.ts';
import { useEntitled } from '@/web/admin/scanning/plan-gate.ts';
import { firstPlan } from '@/web/ui/included-gate.tsx';
import { Badge, Button, Callout, Label, SegmentedControl, Switch } from '@/web/ui/index.ts';
import { useDesigner } from '../designer/context.tsx';
import { cadenceFor, formatSpan, type RollingWallet } from './rolling-leeway.ts';
import { RollingTimeline } from './rolling-timeline.tsx';

// Approved copy (BL17/BL18 lead decision 1); moves to src/shared/copy/scan-badges.ts with BL17's contract change.
export const ROLLING_COPY = {
  title: 'Rolling code',
  toggle: 'Rolling',
  every: 'Every',
  needsScanCode: 'Needs a scan-code barcode.',
  seePlans: 'See plans',
} as const;

const KEY = 'passes.rolling';
const DEFAULT_INTERVAL: RollingInterval = 300;
/** Samsung skips rolling (BL15a), so it has no row while it ships dark. */
const WALLETS: readonly { id: RollingWallet; name: string }[] = [
  { id: 'google', name: 'Google' },
  { id: 'apple', name: 'Apple' },
];
const OPTIONS = ROLLING_INTERVALS.map((s) => ({
  value: String(s) as `${RollingInterval}`,
  label: formatSpan(s),
}));

/** The template's rolling interval (badge-login D10), under the barcode it rotates. */
export function RollingField() {
  const { doc, edit, readOnly, orgId } = useDesigner();
  const entitled = useEntitled(orgId, KEY);
  const id = useId();
  const interval = rollingInterval(doc.manifest);
  const bc = readBarcode(doc);
  const scanCode = bc.enabled && bc.message.kind === 'scanCode';
  const on = interval !== null;
  const plan = entitled ? undefined : firstPlan(KEY);
  const canTurnOn = entitled && scanCode && !readOnly;
  const set = (next: RollingInterval | null) => edit({ op: 'scan-rolling', interval: next });
  return (
    <section
      aria-labelledby={`${id}-title`}
      className="overflow-hidden rounded-lg border border-border bg-surface-raised"
    >
      <h3
        id={`${id}-title`}
        className="border-b border-border px-4 py-3 text-sm font-semibold text-fg-strong"
      >
        {ROLLING_COPY.title}
      </h3>
      <div className="flex min-h-14 items-center justify-between gap-3 px-4 py-3">
        <Label htmlFor={`${id}-switch`} className="text-fg-strong">
          {ROLLING_COPY.toggle}
        </Label>
        <Switch
          id={`${id}-switch`}
          checked={on}
          disabled={on ? readOnly : !canTurnOn}
          onCheckedChange={(next) => set(next ? DEFAULT_INTERVAL : null)}
        />
      </div>
      {plan && !on ? (
        <div className="-mt-1 flex flex-wrap items-center gap-x-3 gap-y-2 px-4 pb-3">
          <Badge tone="accent">{`Included from ${plan.name}`}</Badge>
          {orgId ? (
            <Button variant="link" size="sm" asChild>
              <Link to="/admin/o/$orgId/plan" params={{ orgId }}>
                {ROLLING_COPY.seePlans}
              </Link>
            </Button>
          ) : null}
        </div>
      ) : null}
      {!scanCode && (entitled || on) ? (
        <div className="px-4 pb-4">
          <Callout tone="danger">{ROLLING_COPY.needsScanCode}</Callout>
        </div>
      ) : null}
      {on ? (
        <div className="grid gap-3 border-t border-border px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <span className="text-sm font-medium text-fg-strong" aria-hidden>
              {ROLLING_COPY.every}
            </span>
            <SegmentedControl
              label={ROLLING_COPY.every}
              options={OPTIONS}
              value={String(interval) as `${RollingInterval}`}
              onValueChange={(v) => {
                if (!readOnly) set(Number(v) as RollingInterval);
              }}
            />
          </div>
          <ul className="divide-y divide-border rounded-md border border-border">
            {WALLETS.map((w) => (
              <WalletRow key={w.id} wallet={w} interval={interval} />
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

function WalletRow({
  wallet,
  interval,
}: {
  wallet: { id: RollingWallet; name: string };
  interval: RollingInterval;
}) {
  const c = cadenceFor(wallet.id, interval);
  return (
    <li className="grid gap-2 px-3 py-2.5" data-wallet={wallet.id}>
      <p className="flex flex-wrap gap-x-4 text-sm text-fg-muted">
        <span className="w-16 font-medium text-fg-strong">{wallet.name}</span>
        <span>
          every <b className="font-semibold text-fg-strong">{formatSpan(c.periodS)}</b> · works up
          to <b className="font-semibold text-fg-strong">{formatSpan(c.worksUpToS)}</b>
        </span>
      </p>
      <RollingTimeline cadence={c} />
    </li>
  );
}
