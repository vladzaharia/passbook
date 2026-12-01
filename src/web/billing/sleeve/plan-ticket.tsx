import type { OrgPlanDto } from '@/shared/contracts/org-plan.ts';
import type { Usage } from '@/shared/contracts/usage.ts';
import { PLAN_SLEEVE_COPY as COPY } from '@/shared/copy/plan-sleeve.ts';
import { CALENDAR_ZONE } from '@/shared/time-zone.ts';
import { formatDayIn } from '@/web/lib/format.ts';
import { planTicketModel } from './plan-ticket-model.ts';
import { PunchMeter } from './punch-meter.tsx';
import { Ticket } from './ticket.tsx';
import { TicketStub } from './ticket-stub.tsx';

export interface PlanTicketProps {
  /** Undefined while the plan loads. */
  plan: OrgPlanDto | undefined;
  /** Undefined while usage loads; null when it cannot be read. */
  usage: Usage | null | undefined;
}

/** "Sep 1, 2026" from the subscription's start day, a plain calendar date in the org zone. */
function sinceDay(key: string): string {
  const [y = 0, m = 1, d = 1] = key.split('-').map(Number);
  return formatDayIn(Date.UTC(y, m - 1, d), CALENDAR_ZONE);
}

/** The plan as a ticket: name, price, the billed meters as punches. It has no actions. */
export function PlanTicket({ plan, usage }: PlanTicketProps) {
  if (!plan) return <Ticket loading plan="" title="" stub={<span />} />;
  const m = planTicketModel(plan, usage);
  return (
    <Ticket
      plan={m.plan}
      title={m.title}
      loading={m.pending}
      stamp={m.stamp}
      price={m.price ?? undefined}
      stub={
        m.since ? (
          <TicketStub rows={[{ label: COPY.since, value: sinceDay(m.since) }]} />
        ) : undefined
      }
    >
      {m.rows.map((r) => (
        <PunchMeter
          key={r.id}
          label={r.label}
          value={r.value}
          limit={r.limit}
          hard={r.hard}
          extra={r.extra}
        />
      ))}
    </Ticket>
  );
}
