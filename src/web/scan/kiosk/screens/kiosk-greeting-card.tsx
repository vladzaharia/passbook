import { Check, DoorOpen, Gift, Mail, Smartphone } from 'lucide-react';
import type { KioskView } from '../../../../shared/contracts/scan-kiosk.ts';
import { CUSTOMER_COPY } from '../../../../shared/copy/scan-customer.ts';
import { KIOSK_COPY } from '../../../../shared/copy/scan-kiosk.ts';
import { hasReceiptOffer } from '../reduce-profile.ts';
import { HandoffQr } from './handoff-qr.tsx';
import {
  type Brand,
  type Dispatch,
  fill,
  HANDOFF_HOLD,
  KioskBrand,
  KioskBuddy,
  KioskButton,
  OK_HOLD,
} from './kiosk-chrome.tsx';
import { LiveCodeSeal } from './live-code-seal.tsx';

/** Welcome and goodbye: the band says in or out, the title greets by first name, Done drains. */
export function ResultCard({
  view,
  brand,
  dispatch,
  now = 0,
  liveCode = false,
  receiptOffer,
}: {
  view: KioskView;
  brand: Brand;
  dispatch: Dispatch;
  /** The kiosk clock, for the handoff's minutes left. */
  now?: number;
  /** Show the sealed LiveCode mark: the flag is on and the read was online. */
  liveCode?: boolean;
  receiptOffer?: number | undefined;
}) {
  const out = view.screen === 'goodbye' || view.card?.band === 'out';
  const name = view.greet ?? '';
  const title = name
    ? fill(out ? CUSTOMER_COPY.bye : CUSTOMER_COPY.greet, { name })
    : out
      ? CUSTOMER_COPY.checkedOut
      : CUSTOMER_COPY.checkedIn;
  const Icon = out ? DoorOpen : Check;
  const offer = receiptOffer !== undefined && hasReceiptOffer(view);
  return (
    <main
      className="kview kiosk-result"
      data-testid="kiosk-result"
      data-kiosk-screen={view.screen}
      data-receipt={offer ? '' : undefined}
      data-signal={out ? 'info' : 'success'}
    >
      <KioskBrand brand={brand} />
      <div className="kview-head">
        <p className="cstage-eyebrow kview-eyebrow" aria-hidden>
          &nbsp;
        </p>
        <h1 className="kview-title" aria-live="polite">
          {title}
        </h1>
      </div>
      <section className="kview-stage">
        <div className="kpass">
          <p className="kpass-band">
            <Icon aria-hidden strokeWidth={2.75} />
            {out ? KIOSK_COPY.pass.out : KIOSK_COPY.pass.in}
          </p>
          <div className="kpass-body">
            <p>{brand.name}</p>
            {name ? <strong>{name}</strong> : null}
            {view.hostName ? (
              <small data-testid="kiosk-host">
                {fill(KIOSK_COPY.code.guestOf, { host: view.hostName })}
              </small>
            ) : null}
            <LiveCodeSeal on={liveCode} />
          </div>
        </div>
        {view.handoff ? null : <KioskBuddy status={out ? 'checkedOut' : 'accepted'} />}
      </section>
      {view.handoff ? (
        <aside className="khand" data-testid="kiosk-handoff">
          <HandoffQr url={view.handoff.url} />
          <p>{KIOSK_COPY.handoff.scanToAdd}</p>
          <small>
            {fill(KIOSK_COPY.handoff.expiresIn, {
              m: String(Math.max(1, Math.ceil((view.handoff.expiresAt - now) / 60_000))),
            })}
          </small>
        </aside>
      ) : null}
      <div className="kview-actions" data-pair={offer ? '' : undefined}>
        {view.maskedEmail ? (
          <p className="kview-note" data-testid="kiosk-emailed">
            <span aria-hidden className="kview-note-icon">
              <Mail />
            </span>
            {fill(KIOSK_COPY.handoff.emailed, { maskedEmail: view.maskedEmail })}
          </p>
        ) : null}
        {view.hostName && view.hostNotified ? (
          <p className="kview-note" data-testid="kiosk-host-told">
            {fill(KIOSK_COPY.code.hostTold, { host: view.hostName })}
          </p>
        ) : null}
        {view.reward?.ready ? (
          <p className="kview-note kiosk-reward">
            <span aria-hidden className="kview-note-icon">
              <Gift />
            </span>
            {CUSTOMER_COPY.rewardReady}
          </p>
        ) : null}
        <KioskButton
          full
          tone="quiet"
          hold={view.handoff ? HANDOFF_HOLD : OK_HOLD}
          onClick={() => dispatch({ type: 'done' })}
          testId="kiosk-done"
        >
          {KIOSK_COPY.handoff.done}
        </KioskButton>
        {offer ? (
          <KioskButton
            full
            tone="quiet"
            testId="kiosk-receipt-offer"
            onClick={() => dispatch({ type: 'receiptOffer', epoch: receiptOffer })}
          >
            Visit receipt
          </KioskButton>
        ) : null}
      </div>
    </main>
  );
}

/** "Opened on your phone": the guest took the handoff. */
export function OpenedCard({ brand }: { brand: Brand }) {
  return (
    <main className="kview kiosk-result" data-testid="kiosk-opened" data-signal="success" data-calm>
      <KioskBrand brand={brand} />
      <section aria-live="polite" className="kview-stage">
        <span className="kview-badge" aria-hidden>
          <Smartphone strokeWidth={2.5} />
        </span>
        <h1 className="kview-title">{KIOSK_COPY.handoff.opened}</h1>
        <KioskBuddy status="accepted" />
      </section>
    </main>
  );
}
