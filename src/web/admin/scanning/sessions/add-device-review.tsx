import {
  Bell,
  KeyRound,
  MapPin,
  Monitor,
  MonitorCheck,
  QrCode,
  Smartphone,
  UserRound,
} from 'lucide-react';
import type { ScanRole } from '@/shared/contracts/scan.ts';
import { SCAN_HELP_COPY } from '@/shared/copy/scan-help.ts';
import { WizardReview } from '@/web/ui/index.ts';
import { type AddDeviceDraft, type AddStepId, TILE_LABEL, tileOf } from './add-device-draft.ts';

const TILE_ICON = {
  phone: Smartphone,
  operator: MonitorCheck,
  customer: UserRound,
  monitor: Monitor,
} as const;

/** The device, who signs in and what rings: each band back to its step. */
export function AddReview({
  draft,
  people,
  zones,
  onEdit,
}: {
  draft: AddDeviceDraft;
  people: readonly { id: string; name: string }[];
  zones: readonly { id: string; name: string }[];
  onEdit: (id: AddStepId) => void;
}) {
  const staff = draft.kind === 'staff';
  const tile = tileOf(draft);
  const person = people.find((p) => p.id === draft.personalStaffId)?.name;
  const covered = draft.coverage
    ? zones
        .filter((z) => draft.coverage?.includes(z.id))
        .map((z) => z.name)
        .join(', ')
    : '';
  return (
    <WizardReview<AddStepId>
      onEdit={onEdit}
      consequences={[{ icon: QrCode, text: 'A pairing code follows.' }]}
      sections={[
        {
          id: 'device',
          title: 'Device',
          rows: [
            {
              icon: TILE_ICON[tile],
              title: draft.name.trim(),
              line: TILE_LABEL[tile],
              ...(staff ? { meta: `Input: ${SCAN_HELP_COPY.input[draft.input]}` } : {}),
            },
          ],
        },
        ...(staff
          ? [
              {
                id: 'signin' as const,
                title: 'Sign-in',
                rows: [
                  {
                    icon: KeyRound,
                    title:
                      draft.ownership === 'personal'
                        ? `${SCAN_HELP_COPY.ownership.personal} · ${person ?? ''}`
                        : SCAN_HELP_COPY.ownership.shared,
                    meta: `Up to ${SCAN_HELP_COPY.ceiling[draft.ceiling satisfies ScanRole]}`,
                  },
                ],
              },
              {
                id: 'alerts' as const,
                title: 'Alerts',
                rows: [
                  {
                    icon: Bell,
                    title:
                      draft.alerts === 'default' ? 'Default' : SCAN_HELP_COPY.alerts[draft.alerts],
                  },
                  { icon: MapPin, title: covered || 'All zones' },
                ],
              },
            ]
          : []),
      ]}
    />
  );
}
