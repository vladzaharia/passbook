import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { ReceiptLocatorSchema } from '../../../shared/contracts/profile-receipt.ts';
import { Button } from '../../ui/button.tsx';
import { SharingQr } from './sharing-qr.tsx';
import './receipt-offer.css';

export function useReceiptDeadline(expiresAt: number, onClose: () => void) {
  const close = useRef(onClose);
  const [closed, setClosed] = useState(false);
  const finished = useRef(false);
  const finish = useCallback(() => {
    if (finished.current) return;
    finished.current = true;
    setClosed(true);
    close.current();
  }, []);
  useLayoutEffect(() => {
    close.current = onClose;
  }, [onClose]);
  useLayoutEffect(() => {
    if (closed) return;
    const remaining = expiresAt - Date.now();
    if (!(remaining > 0) || document.hidden || !navigator.onLine) {
      finish();
      return;
    }
    const timer = window.setTimeout(finish, remaining);
    window.addEventListener('pagehide', finish);
    window.addEventListener('offline', finish);
    document.addEventListener('visibilitychange', finish);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pagehide', finish);
      window.removeEventListener('offline', finish);
      document.removeEventListener('visibilitychange', finish);
    };
  }, [expiresAt, closed, finish]);
  const active = !closed && expiresAt > Date.now() && !document.hidden && navigator.onLine;
  return { active, finish };
}

export function ReceiptOffer({
  locator,
  expiresAt,
  onClose,
}: {
  locator: string;
  expiresAt: number;
  onClose: () => void;
}) {
  const { active, finish } = useReceiptDeadline(expiresAt, onClose);
  if (!active || !ReceiptLocatorSchema.safeParse(locator).success) return null;
  return (
    <section className="scan-receipt-offer" aria-label="Visit receipt">
      <SharingQr step="receipt" locator={locator} />
      <Button variant="outline" onClick={finish}>
        Close
      </Button>
    </section>
  );
}
