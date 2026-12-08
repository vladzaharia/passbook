import {
  ArrowLeftRight,
  Clock,
  Layers,
  Monitor,
  MonitorSmartphone,
  RefreshCw,
  ScanLine,
  Ticket,
  UserCheck,
  UserSearch,
} from 'lucide-react';
import { zoneLabel } from '@/web/lib/timezones.ts';
import { WizardReview } from '@/web/ui/index.ts';
import { customerOn, type SessionDraft } from './draft.ts';
import { ruleLabel, type SessionStepId } from './session-steps.ts';

const DIRECTION = { pass: 'Pass rules', in: 'In', out: 'Out', both: 'Both' } as const;

const CONSEQUENCES = [{ icon: RefreshCw, text: 'Devices added to it follow these rules.' }];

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
            ...(zones
              ? [{ icon: Layers, title: `${zones} ${zones === 1 ? 'zone' : 'zones'}` }]
              : []),
          ],
        },
        {
          id: 'customer',
          title: 'Screen',
          rows: [
            {
              icon: MonitorSmartphone,
              title: customerOn(draft) ? 'Customised' : 'Default',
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
              line: { none: 'Camera', barcode: 'Hardware scanner', nfc: 'NFC' }[draft.reader],
            },
            { icon: UserSearch, title: draft.lookup ? 'Name search' : 'No name search' },
            {
              icon: UserCheck,
              title: draft.staffSignIn ? 'Staff sign in' : 'No staff sign-in',
              line: draft.hardLimit ? 'Hard limit' : undefined,
            },
          ],
        },
      ]}
    />
  );
}
