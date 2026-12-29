import { useLayoutEffect, useRef } from 'react';
import { ReceiptOffer, useReceiptDeadline } from '../profile/receipt-offer.tsx';
import './receipt-action.css';

export function ReceiptDialog({
  locator,
  expiresAt,
  open,
  close,
}: {
  locator: string;
  expiresAt: number;
  open: boolean;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const { active, finish } = useReceiptDeadline(expiresAt, close);
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog || !open || !active) return;
    dialog.showModal();
    // Global operator shortcuts must not act on the staff screen under the customer view.
    const stop = (event: KeyboardEvent) => event.stopPropagation();
    window.addEventListener('keydown', stop, true);
    return () => {
      window.removeEventListener('keydown', stop, true);
      dialog.close();
    };
  }, [active, open]);

  if (!active || !open) return null;
  return (
    <dialog
      ref={ref}
      className="scan-receipt-dialog"
      aria-label="Visit receipt"
      onCancel={(event) => {
        event.preventDefault();
        finish();
      }}
    >
      <ReceiptOffer locator={locator} expiresAt={expiresAt} onClose={finish} />
    </dialog>
  );
}
