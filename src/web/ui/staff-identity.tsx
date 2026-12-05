import { Crown, DoorOpen, Lock, Monitor } from 'lucide-react';
import type { CSSProperties, ReactNode } from 'react';
import { SCAN_COPY } from '../../shared/copy/scan.ts';
import { STAFF_PRESENCE_LABEL } from '../../shared/copy/staff-presence.ts';
import { cn } from '../lib/cn.ts';
import { hueOf, initialsOf } from './avatar.tsx';
import './staff-identity.css';

export type StaffRole = 'door' | 'desk' | 'manager';
export type StaffPresence = 'live' | 'locked' | 'disabled';

const ROLE_ICON = { manager: Crown, desk: Monitor, door: DoorOpen } as const;

/**
 * A staff member: initials on a hue, a presence dot (pulsing green scanning now, amber lock when
 * locked, greyscale when disabled), name, role pill and one meta line.
 */
export function StaffIdentity({
  name,
  role,
  presence,
  meta,
  metaTone,
  nameAfter,
  big = false,
  className,
}: {
  name: string;
  role: StaffRole;
  presence?: StaffPresence | undefined;
  meta?: ReactNode;
  metaTone?: 'warn' | 'quiet' | undefined;
  /** Inline after the name, before the role pill (the linked-person icon). */
  nameAfter?: ReactNode;
  big?: boolean;
  className?: string;
}) {
  const Icon = ROLE_ICON[role];
  const label = SCAN_COPY.mode[role];
  return (
    <div className={cn('wl-si', className)} data-big={big || undefined}>
      <span
        className="wl-si-av"
        style={{ '--h': hueOf(name) } as CSSProperties}
        data-off={presence === 'disabled' || undefined}
        aria-hidden
      >
        {initialsOf(name)}
        {presence === 'live' || presence === 'locked' ? (
          <span className="wl-si-pres" data-presence={presence}>
            {presence === 'locked' ? <Lock /> : null}
          </span>
        ) : null}
      </span>
      <div className="wl-si-tx">
        <div className="wl-si-nm">
          <b title={name}>{name}</b>
          {nameAfter}
          <span className="wl-si-role">
            <Icon aria-hidden />
            {label}
          </span>
          {presence ? <span className="sr-only">, {STAFF_PRESENCE_LABEL[presence]}</span> : null}
        </div>
        {meta ? (
          <span className="wl-si-mt" data-tone={metaTone}>
            {meta}
          </span>
        ) : null}
      </div>
    </div>
  );
}
