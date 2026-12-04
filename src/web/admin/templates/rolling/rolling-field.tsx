import { Link } from '@tanstack/react-router';
import { useId, useRef } from 'react';
import { messageIsScanCode } from '@/passkit/template/scan-rolling.ts';
import type { TemplateManifest } from '@/passkit/types.ts';
import { ROLLING_COPY } from '@/shared/copy/template-rolling.ts';
import { readBarcode } from '@/shared/designer-ops/apply-more.ts';
import { hasRolling, rollingInterval } from '@/shared/designer-ops/apply-scan-rolling.ts';
import { ROLLING_INTERVALS, type RollingInterval } from '@/shared/rolling-code.ts';
import { useEntitled } from '@/web/admin/scanning/plan-gate.ts';
import { firstPlan } from '@/web/ui/included-gate.tsx';
import {
  Button,
  Callout,
  Card,
  CardBody,
  CardHeader,
  PlanBadge,
  SegmentedControl,
  SwitchRow,
} from '@/web/ui/index.ts';
import { useDesigner } from '../designer/context.tsx';
import { cadenceFor, formatInterval, type RollingWallet } from './rolling-cadence.ts';
import { RollingTimeline } from './rolling-timeline.tsx';

const KEY = 'passes.rolling';
const DEFAULT_INTERVAL: RollingInterval = 300;
/** Samsung skips rolling (BL15a), so it has no row while it ships dark. */
const WALLETS: readonly RollingWallet[] = ['google', 'apple'];

/** The template's rolling interval (badge-login D10), under the barcode it rotates. */
export function RollingField() {
  const { doc, edit, readOnly, orgId } = useDesigner();
  const entitled = useEntitled(orgId, KEY);
  const errorId = useId();
  // Whether turning Rolling on here created the scan block, so turning it off can take it away again.
  const createdScan = useRef(false);
  const on = hasRolling(doc.manifest);
  const interval = rollingInterval(doc.manifest);
  const scanCode =
    readBarcode(doc).enabled && messageIsScanCode(doc.manifest as unknown as TemplateManifest);
  const plan = entitled ? undefined : firstPlan(KEY);
  const toggle = (next: boolean) => {
    if (next) {
      createdScan.current = doc.manifest.scan === undefined;
      edit({ op: 'scan-rolling', interval: DEFAULT_INTERVAL });
    } else {
      edit({ op: 'scan-rolling', interval: null, dropScan: createdScan.current });
      createdScan.current = false;
    }
  };
  const error = !on
    ? null
    : interval === null
      ? ROLLING_COPY.badInterval
      : scanCode
        ? null
        : ROLLING_COPY.needsScanCode;
  return (
    <Card data-field="rolling">
      <CardHeader as="h3" title={ROLLING_COPY.title} />
      <CardBody className="grid gap-3">
        <SwitchRow
          label={ROLLING_COPY.toggle}
          checked={on}
          disabled={readOnly || (!on && !(entitled && scanCode))}
          onCheckedChange={toggle}
        />
        {plan ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <PlanBadge plan={plan.id}>{ROLLING_COPY.includedFrom(plan.name)}</PlanBadge>
            {orgId ? (
              <Button variant="link" size="sm" asChild>
                <Link to="/admin/o/$orgId/plan" params={{ orgId }}>
                  {ROLLING_COPY.seePlans}
                </Link>
              </Button>
            ) : null}
          </div>
        ) : null}
        {error ? (
          <div id={errorId}>
            <Callout tone="danger">{error}</Callout>
          </div>
        ) : !on && !scanCode && entitled ? (
          <Callout tone="info">{ROLLING_COPY.needsScanCode}</Callout>
        ) : null}
        {on ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              {/* The radiogroup is named by its label; this is the same word for sighted readers. */}
              <span className="text-sm font-medium text-fg-strong" aria-hidden>
                {ROLLING_COPY.every}
              </span>
              <SegmentedControl
                label={ROLLING_COPY.every}
                options={ROLLING_INTERVALS.map((s) => ({
                  value: String(s) as `${RollingInterval}`,
                  label: formatInterval(s),
                  disabled: readOnly,
                }))}
                value={String(interval ?? '') as `${RollingInterval}`}
                aria-describedby={error ? errorId : undefined}
                onValueChange={(v) =>
                  edit({ op: 'scan-rolling', interval: Number(v) as RollingInterval })
                }
              />
            </div>
            {interval !== null ? (
              <ul className="divide-y divide-border rounded-md border border-border">
                {WALLETS.map((w) => (
                  <WalletRow key={w} wallet={w} interval={interval} />
                ))}
              </ul>
            ) : null}
          </>
        ) : null}
      </CardBody>
    </Card>
  );
}

function WalletRow({ wallet, interval }: { wallet: RollingWallet; interval: RollingInterval }) {
  const c = cadenceFor(wallet, interval);
  return (
    <li className="grid gap-2 px-3 py-2.5" data-wallet={wallet}>
      <p className="flex flex-wrap gap-x-4 text-sm text-fg-muted">
        <span className="w-16 font-medium text-fg-strong">{ROLLING_COPY.wallets[wallet]}</span>
        <span>{ROLLING_COPY.cadence(formatInterval(c.periodS), formatInterval(c.worksUpToS))}</span>
      </p>
      <RollingTimeline cadence={c} />
    </li>
  );
}
