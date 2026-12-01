import type { LucideIcon } from 'lucide-react';
import {
  Ban,
  CircleCheck,
  Clock,
  CreditCard,
  Eye,
  FlaskConical,
  Info,
  OctagonX,
  RefreshCw,
  TriangleAlert,
  WifiOff,
} from 'lucide-react';
import type { HTMLAttributes, ReactNode } from 'react';
import { BannerBar, type Look } from './banner-bar.tsx';

/** A state that holds while it is true (unify-screens spec 3.9). */
export type BannerTone =
  | 'offline'
  | 'read-only'
  | 'restricted'
  | 'suspended'
  | 'test'
  | 'past-due'
  | 'grace'
  | 'reconnect'
  | 'incident-notice'
  | 'incident-degraded'
  | 'incident-outage'
  | 'incident-resolved';

const TONE: Record<BannerTone, { icon: LucideIcon; look: Look }> = {
  offline: { icon: WifiOff, look: 'system' },
  restricted: { icon: OctagonX, look: 'refused' },
  suspended: { icon: Ban, look: 'system' },
  'read-only': { icon: Eye, look: 'system' },
  test: { icon: FlaskConical, look: 'heads-up' },
  'past-due': { icon: CreditCard, look: 'heads-up' },
  grace: { icon: Clock, look: 'heads-up' },
  reconnect: { icon: RefreshCw, look: 'heads-up' },
  'incident-notice': { icon: Info, look: 'system' },
  'incident-degraded': { icon: TriangleAlert, look: 'heads-up' },
  'incident-outage': { icon: OctagonX, look: 'refused' },
  'incident-resolved': { icon: CircleCheck, look: 'ok' },
};

export interface BannerProps extends Omit<HTMLAttributes<HTMLDivElement>, 'children'> {
  tone: BannerTone;
  /** One line. */
  children: ReactNode;
  /** At most one: a small button or link. */
  action?: ReactNode;
}

/**
 * A slim bar: the tone's tint and icon, one line, at most one action. Offline, read-only,
 * restricted, suspended, Test, past due, grace and reconnect; never a Callout at the top of a page.
 */
export function Banner({ tone, children, action, className, ...rest }: BannerProps) {
  const { icon, look } = TONE[tone];
  return (
    <BannerBar tone={tone} look={look} icon={icon} action={action} className={className} {...rest}>
      {children}
    </BannerBar>
  );
}
