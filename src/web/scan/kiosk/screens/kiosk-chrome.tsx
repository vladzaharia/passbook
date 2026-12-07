import type { ReactNode } from 'react';
import { Buddy } from '../../../ui/art/index.ts';
import { sleep } from '../../buddy/sleep.tsx';
import { CustomerBuddy, type CustomerBuddyStatus } from '../../live/customer-buddy.tsx';
import { ScanOrgLogo } from '../../platform/scan-branding.tsx';
import { SheetButton } from '../../staff-sheet/sheet-frame.tsx';
import type { KioskController } from '../controller.ts';
import { KIOSK_TIMING } from '../timing.ts';

export const fill = (text: string, values: Record<string, string>): string =>
  text.replace(/\{(\w+)\}/g, (m, k: string) => values[k] ?? m);

export interface Brand {
  name: string;
  logoUrl: string | null;
}

export function KioskBrand({ brand }: { brand: Brand }) {
  return (
    <header className="kbrand">
      <span className="kbrand-mark">
        <ScanOrgLogo
          className="kbrand-logo"
          src={brand.logoUrl}
          name=""
          fallback={<span aria-hidden>{brand.name.charAt(0).toUpperCase() || 'P'}</span>}
        />
      </span>
      <p>{brand.name}</p>
    </header>
  );
}

export function KioskBuddy({
  status,
  replay = 0,
}: {
  /** `sleep` is the Back soon pose. */
  status: CustomerBuddyStatus | 'sleep';
  replay?: number;
}) {
  return (
    <div aria-hidden="true" className="kview-buddy">
      {status === 'sleep' ? (
        <Buddy {...sleep} className="cstage-buddy-art" size="xl-scan" />
      ) : (
        <CustomerBuddy className="cstage-buddy-art" status={status} replay={replay} />
      )}
    </div>
  );
}

/** A big touch button: the shared sheet button, with Lobby's hold ring and icon. */
export function KioskButton({
  children,
  onClick,
  tone = 'primary',
  hold,
  testId,
  full,
  disabled,
  icon,
  busy,
}: {
  children: ReactNode;
  onClick: () => void;
  tone?: 'primary' | 'quiet';
  /** Ms the button drains over before the screen ends itself. */
  hold?: number;
  testId?: string;
  /** Fills the row. */
  full?: boolean;
  disabled?: boolean;
  /** A decorative icon before the label. */
  icon?: ReactNode;
  /** Shows a spinner and ignores taps while a request runs. */
  busy?: boolean;
}) {
  return (
    <SheetButton
      className="kbtn"
      tone={tone}
      full={Boolean(full)}
      data-hold={hold ? '' : undefined}
      style={hold ? ({ '--kiosk-hold': `${hold}ms` } as React.CSSProperties) : undefined}
      testId={testId}
      disabled={disabled}
      aria-busy={busy ? 'true' : undefined}
      onClick={busy ? () => undefined : onClick}
    >
      {busy ? <span className="kbtn-spin" aria-hidden /> : null}
      {hold ? <span className="kbtn-ring" aria-hidden /> : null}
      {icon}
      <span className="kbtn-label">{children}</span>
    </SheetButton>
  );
}

export const OK_HOLD = KIOSK_TIMING.OK_HOLD;
export const HANDOFF_HOLD = KIOSK_TIMING.HANDOFF_HOLD;
export const REFUSED_HOLD = KIOSK_TIMING.REFUSED_HOLD;
export type Dispatch = KioskController['dispatch'];
