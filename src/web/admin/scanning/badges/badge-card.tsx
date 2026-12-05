import { IdCard } from 'lucide-react';
import { CredentialChip } from '@/web/ui/credential-chip.tsx';
import type { StaffBadge } from './badge-api.ts';
import { BADGE_ADMIN_COPY as C } from './badge-copy.ts';
import './badge-panel.css';

/** The pass factor (LiveCode or Static), then "+ PIN" once a badge PIN is set. */
function cardKinds(badge: StaffBadge, pinSet: boolean) {
  return [...(badge.factor ? [badge.factor] : []), ...(pinSet ? (['pin'] as const) : [])];
}

/** The badge as a dark card: its pass name, the org, and the credentials it signs in with. */
export function BadgeCard({
  badge,
  org,
  pinSet,
}: {
  badge: StaffBadge;
  org: string;
  pinSet: boolean;
}) {
  return (
    <div className="wl-bcard">
      <span className="wl-bcard-qr" aria-hidden>
        <IdCard />
      </span>
      <div className="wl-bcard-tx">
        <h3>{badge.templateName ?? C.badgeTitle}</h3>
        {org ? <span className="wl-bcard-org">{org}</span> : null}
        <div className="wl-bcard-cc">
          {cardKinds(badge, pinSet).map((kind) => (
            <CredentialChip key={kind} compact kind={kind} />
          ))}
        </div>
      </div>
    </div>
  );
}
