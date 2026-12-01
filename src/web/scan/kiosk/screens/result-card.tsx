import { Check, DoorOpen, Smartphone } from 'lucide-react';
import type { KioskView } from '../../../../shared/contracts/scan-kiosk.ts';
import { CUSTOMER_COPY } from '../../../../shared/copy/scan-customer.ts';
import { KIOSK_COPY } from '../../../../shared/copy/scan-kiosk.ts';
import {
  type Brand,
  type Dispatch,
  fill,
  KioskBrand,
  KioskBuddy,
  KioskButton,
  OK_HOLD,
} from './kiosk-chrome.tsx';

/** Welcome and goodbye: the band says in or out, the title greets by first name, Done drains. */
export function ResultCard({
  view,
  brand,
  dispatch,
}: {
  view: KioskView;
  brand: Brand;
  dispatch: Dispatch;
}) {
  const out = view.screen === 'goodbye' || view.card?.band === 'out';
  const name = view.greet ?? '';
  const title = name
    ? fill(out ? CUSTOMER_COPY.bye : CUSTOMER_COPY.greet, { name })
    : out
      ? CUSTOMER_COPY.checkedOut
      : CUSTOMER_COPY.checkedIn;
  const Icon = out ? DoorOpen : Check;
  return (
    <main
      className="cstage kiosk-result"
      data-testid="kiosk-result"
      data-kiosk-screen={view.screen}
      data-signal={out ? 'info' : 'success'}
    >
      <KioskBrand brand={brand} />
      <section aria-live="polite" className="cstage-copy">
        <span className="cstage-badge" aria-hidden>
          <Icon strokeWidth={2.5} />
        </span>
        <p className="cstage-eyebrow">{out ? KIOSK_COPY.pass.out : KIOSK_COPY.pass.in}</p>
        <h1>{title}</h1>
        {view.reward?.ready ? (
          <p className="cstage-hint kiosk-reward">{CUSTOMER_COPY.rewardReady}</p>
        ) : null}
        <KioskButton hold={OK_HOLD} onClick={() => dispatch({ type: 'done' })} testId="kiosk-done">
          {KIOSK_COPY.handoff.done}
        </KioskButton>
      </section>
      <KioskBuddy status={out ? 'checkedOut' : 'accepted'} />
    </main>
  );
}

/** "Opened on your phone": the guest took the handoff. */
export function OpenedCard({ brand }: { brand: Brand }) {
  return (
    <main className="cstage kiosk-result" data-testid="kiosk-opened" data-signal="success">
      <KioskBrand brand={brand} />
      <section aria-live="polite" className="cstage-copy">
        <span className="cstage-badge" aria-hidden>
          <Smartphone strokeWidth={2.5} />
        </span>
        <h1>{KIOSK_COPY.handoff.opened}</h1>
      </section>
      <KioskBuddy status="accepted" />
    </main>
  );
}
