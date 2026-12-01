import type { ReactNode } from 'react';
import type { OrgPlanDto } from '@/shared/contracts/org-plan.ts';
import { PRESET_LABEL } from '@/shared/copy/entitlements.ts';
import { PLAN_COPY } from '@/shared/copy/plans.ts';
import { CALENDAR_ZONE } from '@/shared/time-zone.ts';
import { ENTITY } from '@/web/lib/entities.ts';
import { formatDayIn } from '@/web/lib/format.ts';
import { Badge, Card, CardBody, CardHeader, KeyValue, MetaLink } from '@/web/ui/index.ts';
import { planIcon } from '../features/plan-icons.ts';

const INTERVAL = { month: 'Monthly', year: 'Yearly' } as const;

const nameOf = (id: string): string => (PRESET_LABEL as Record<string, string>)[id] ?? id;

/** "Sep 1, 2026" from a plain start day. */
function sinceDay(key: string): string {
  const [y = 0, m = 1, d = 1] = key.split('-').map(Number);
  return formatDayIn(Date.UTC(y, m - 1, d), CALENDAR_ZONE);
}

/** The plan card: what the org is on, what it is billed on, and where its changes are logged. */
export function PlanAside({
  orgId,
  preset,
  presetLabel,
  plan,
  actions,
}: {
  orgId: string;
  preset: string;
  presetLabel: string;
  /** Undefined while it loads. */
  plan: OrgPlanDto | undefined;
  actions: ReactNode;
}) {
  const Icon = planIcon(preset);
  const sub = plan?.subscription ?? null;
  const items = [
    ...(sub
      ? [
          { label: 'Catalog', value: `v${sub.catalogVersion}` },
          { label: 'Billed', value: INTERVAL[sub.interval] },
          { label: 'Since', value: sinceDay(sub.startsOn) },
          ...(sub.planId !== preset
            ? [{ label: 'Billed as', value: <Badge tone="warning">{nameOf(sub.planId)}</Badge> }]
            : []),
        ]
      : []),
    {
      label: 'History',
      value: (
        <MetaLink
          to="/admin/platform/audit"
          search={{ filterOrgId: orgId }}
          icon={ENTITY.audit.icon}
        >
          Audit log
        </MetaLink>
      ),
    },
  ];
  return (
    <Card>
      <CardHeader title={PLAN_COPY.title} actions={actions} />
      <CardBody className="flex flex-col gap-4">
        <div className="flex min-h-11 items-center gap-3">
          <Icon aria-hidden className="size-8 shrink-0" />
          <span className="min-w-0 truncate text-base font-semibold text-fg-strong">
            {presetLabel}
          </span>
        </div>
        <KeyValue items={items} />
      </CardBody>
    </Card>
  );
}
