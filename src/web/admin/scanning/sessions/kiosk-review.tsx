import {
  DoorOpen,
  FileText,
  LayoutGrid,
  Mail,
  Monitor,
  Plus,
  QrCode,
  ScanLine,
  ShieldCheck,
  Ticket,
  UserPlus,
} from 'lucide-react';
import { zoneLabel } from '@/web/lib/timezones.ts';
import { WizardReview } from '@/web/ui/index.ts';
import { type KioskDraft, type KioskStepId, WALKIN_KEYS } from './kiosk-draft.ts';
import { DIRECTION_LABEL, ENTRY_LABEL, KIND_LABEL } from './kiosk-steps-a.tsx';
import { FIELD_LABEL, HANDOFF_LABEL, ROLE_LABEL } from './kiosk-steps-b.tsx';
import { hoursSentence } from './session-hours.ts';

/** The ways in the draft turns on, in the dialog's order. */
export const waysIn = (draft: KioskDraft) =>
  (Object.keys(ENTRY_LABEL) as (keyof typeof ENTRY_LABEL)[])
    .filter((k) => draft.entries[k])
    .map((k) => ENTRY_LABEL[k]);

export function KioskReview({
  draft,
  presetLabel,
  presetLine,
  templateName,
  agreementNames,
  timeZone,
  addsToSession,
  sessionHours,
  onEdit,
}: {
  draft: KioskDraft;
  presetLabel: string;
  presetLine: string;
  templateName: string | undefined;
  agreementNames: string[];
  timeZone: string;
  addsToSession: boolean;
  /** The session's hours in words, shown when the kiosk keeps them. */
  sessionHours: string;
  onEdit: (id: KioskStepId) => void;
}) {
  const own = (on: boolean, hours: KioskDraft['hours'], fallback: string) =>
    on && hours ? `${hoursSentence({ ...hours, dates: {} })} (${zoneLabel(timeZone)})` : fallback;
  const asks = WALKIN_KEYS.filter((k) => draft.fields[k] !== 'off').map((k) => FIELD_LABEL[k]);
  return (
    <WizardReview<KioskStepId>
      onEdit={onEdit}
      consequences={[
        { icon: QrCode, text: 'A pairing code follows.' },
        ...(addsToSession
          ? [{ icon: Plus, text: 'The walk-in pass is added to the session.' }]
          : []),
      ]}
      sections={[
        {
          id: 'preset',
          title: 'Preset',
          rows: [{ icon: LayoutGrid, title: presetLabel, line: presetLine }],
        },
        {
          id: 'door',
          title: 'Door',
          rows: [
            {
              icon: DoorOpen,
              title: draft.name.trim(),
              line: `${DIRECTION_LABEL[draft.direction]} · ${own(draft.ownHours, draft.hours, `${sessionHours} (${zoneLabel(timeZone)})`)}`,
            },
          ],
        },
        {
          id: 'checkin',
          title: 'Check-in',
          rows: [
            {
              icon: ScanLine,
              title: waysIn(draft).join(', '),
              ...(draft.entries.findMe
                ? { line: `Find me by ${draft.findMeKinds.map((k) => KIND_LABEL[k]).join(', ')}` }
                : {}),
            },
          ],
        },
        ...(draft.entries.walkIn
          ? [
              {
                id: 'walkin' as const,
                title: 'Walk-in',
                rows: [
                  {
                    icon: Ticket,
                    title: templateName ?? 'Loading',
                    line: `Asks for ${asks.join(', ')}`,
                  },
                  { icon: Mail, title: 'Email the host', meta: draft.emailHost ? 'On' : 'Off' },
                  { icon: UserPlus, title: 'Pass handoff', meta: HANDOFF_LABEL[draft.handoff] },
                  {
                    icon: FileText,
                    title: 'Agreements',
                    ...(agreementNames.length
                      ? { line: agreementNames.join(', ') }
                      : { meta: 'None' }),
                  },
                ],
              },
            ]
          : []),
        {
          id: 'screen',
          title: 'Screen',
          rows: [
            {
              icon: Monitor,
              title: 'When unstaffed',
              line: `"${draft.unstaffedText.trim()}" · Staffed ${own(draft.ownStaffed, draft.staffedHours, 'same as hours')}`,
              meta: `Reset ${draft.idleReset} s`,
            },
          ],
        },
        {
          id: 'staff',
          title: 'Staff',
          rows: [
            {
              icon: ShieldCheck,
              title: `${ROLE_LABEL[draft.exitRole]} leaves kiosk mode`,
              line: `${ROLE_LABEL[draft.overrideRole]} overrides a refusal`,
            },
          ],
        },
      ]}
    />
  );
}
