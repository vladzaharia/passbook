import { zoneLabel } from '@/web/lib/timezones.ts';
import { WizardReview } from '@/web/ui/index.ts';
import { type KioskDraft, type KioskStepId, WALKIN_KEYS } from './kiosk-draft.ts';
import { DIRECTION_LABEL, ENTRY_LABEL, KIND_LABEL } from './kiosk-steps-a.tsx';
import { FIELD_LABEL, HANDOFF_LABEL, ROLE_LABEL } from './kiosk-steps-b.tsx';
import { hoursSentence } from './session-hours.ts';

export function KioskReview({
  draft,
  presetLabel,
  templateName,
  agreementNames,
  timeZone,
  addsToSession,
  onEdit,
}: {
  draft: KioskDraft;
  presetLabel: string;
  templateName: string | undefined;
  agreementNames: string[];
  timeZone: string;
  addsToSession: boolean;
  onEdit: (id: KioskStepId) => void;
}) {
  const ways = (Object.keys(ENTRY_LABEL) as (keyof typeof ENTRY_LABEL)[])
    .filter((k) => draft.entries[k])
    .map((k) => ENTRY_LABEL[k])
    .join(', ');
  const own = (on: boolean, hours: KioskDraft['hours'], fallback: string) =>
    on && hours ? `${hoursSentence({ ...hours, dates: {} })} (${zoneLabel(timeZone)})` : fallback;
  return (
    <WizardReview<KioskStepId>
      onEdit={onEdit}
      sections={[
        { id: 'preset', title: 'Preset', items: [{ label: 'Preset', value: presetLabel }] },
        {
          id: 'door',
          title: 'Door',
          items: [
            { label: 'Name', value: draft.name.trim() },
            { label: 'Direction', value: DIRECTION_LABEL[draft.direction] },
            { label: 'Hours', value: own(draft.ownHours, draft.hours, 'Session hours') },
          ],
        },
        {
          id: 'checkin',
          title: 'Check-in',
          items: [
            { label: 'Ways in', value: ways },
            ...(draft.entries.findMe
              ? [
                  {
                    label: 'Find me',
                    value: draft.findMeKinds.map((k) => KIND_LABEL[k]).join(', '),
                  },
                ]
              : []),
          ],
        },
        ...(draft.entries.walkIn
          ? [
              {
                id: 'walkin' as const,
                title: 'Walk-in',
                items: [
                  { label: 'Pass', value: templateName ?? '' },
                  ...(addsToSession
                    ? [{ label: 'Session', value: 'Adds this pass to the session' }]
                    : []),
                  {
                    label: 'Asks for',
                    value: WALKIN_KEYS.filter((k) => draft.fields[k] !== 'off')
                      .map((k) => FIELD_LABEL[k])
                      .join(', '),
                  },
                  { label: 'Handoff', value: HANDOFF_LABEL[draft.handoff] },
                  { label: 'Email the host', value: draft.emailHost ? 'On' : 'Off' },
                  { label: 'Agreements', value: agreementNames.join(', ') || 'None' },
                ],
              },
            ]
          : []),
        {
          id: 'screen',
          title: 'Screen',
          items: [
            {
              label: 'Staffed hours',
              value: own(draft.ownStaffed, draft.staffedHours, 'Same as hours'),
            },
            { label: 'No one at the desk', value: draft.unstaffedText.trim() },
            { label: 'Reset after idle', value: `${draft.idleReset} s` },
          ],
        },
        {
          id: 'staff',
          title: 'Staff',
          items: [
            { label: 'Leave kiosk mode', value: ROLE_LABEL[draft.exitRole] },
            { label: 'Override a refusal', value: ROLE_LABEL[draft.overrideRole] },
          ],
        },
      ]}
    />
  );
}
