import {
  ArrowLeftRight,
  Clock,
  Layers,
  Monitor,
  MonitorSmartphone,
  RefreshCw,
  ScanLine,
  Ticket,
  UserSearch,
} from 'lucide-react';
import { zoneLabel } from '@/web/lib/timezones.ts';
import { WizardReview } from '@/web/ui/index.ts';
import type { SessionDraft } from './draft.ts';
import { customerOn } from './session-customer-fields.tsx';
import { ruleLabel, type SessionStepId } from './session-steps.ts';

const DIRECTION = { pass: 'Pass rules', in: 'In', out: 'Out', both: 'Both' } as const;

const CONSEQUENCES = [{ icon: RefreshCw, text: 'Paired devices switch to it at their next sync.' }];

/** What the session will do, by step, each with a way back to change it. */
export function SessionReview({
  draft,
  orgName,
  onEdit,
}: {
  draft: SessionDraft;
  orgName: string | undefined;
  onEdit: (id: SessionStepId) => void;
}) {
  const n = draft.templateIds.length + draft.eventIds.length;
  const zones = draft.zoneIds?.length ?? 0;
  return (
    <WizardReview<SessionStepId>
      onEdit={onEdit}
      consequences={CONSEQUENCES}
      sections={[
        {
          id: 'passes',
          title: 'Passes',
          rows: [
            {
              icon: Ticket,
              title: draft.name.trim(),
              line: draft.accepts === 'all' ? 'Any pass type' : `${n} selected`,
              ...(orgName ? { meta: orgName } : {}),
            },
            {
              icon: Clock,
              title: draft.hoursOn ? 'Set hours' : 'Always open',
              line: zoneLabel(draft.timeZone),
            },
          ],
        },
        { id: 'rules', title: 'Admission', rows: [{ icon: ScanLine, title: ruleLabel(draft) }] },
        {
          id: 'access',
          title: 'Access',
          rows: [
            { icon: ArrowLeftRight, title: DIRECTION[draft.direction], line: 'Direction' },
            {
              icon: Layers,
              title: zones ? `${zones} ${zones === 1 ? 'zone' : 'zones'}` : 'No zones',
            },
          ],
        },
        {
          id: 'customer',
          title: 'Screen',
          rows: [
            {
              icon: MonitorSmartphone,
              title: customerOn(draft.customer) ? 'Customised' : 'Default',
              line: draft.customer?.welcome?.trim() || undefined,
            },
          ],
        },
        {
          id: 'defaults',
          title: 'Devices',
          rows: [
            {
              icon: Monitor,
              title: draft.flow === 'choose' ? 'Review before check-in' : 'Check in automatically',
              line: draft.reader === 'barcode' ? 'Hardware scanner' : 'Camera',
            },
            { icon: UserSearch, title: draft.lookup ? 'Look up people' : 'No lookup' },
          ],
        },
      ]}
    />
  );
}
