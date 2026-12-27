import { useLayoutEffect, useRef, useState } from 'react';
import { Button } from '../../ui/button.tsx';
import { ReceiptOffer, useReceiptDeadline } from '../profile/receipt-offer.tsx';
import './receipt-action.css';

export function ReceiptAction({ expiresAt }: { expiresAt: number }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDialogElement>(null);
  const { active, finish } = useReceiptDeadline(expiresAt, () => setOpen(false));
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog || !open || !active) return;
    dialog.showModal();
    return () => dialog.close();
  }, [active, open]);

  if (!active) return null;
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)} aria-haspopup="dialog">
        Visit receipt
      </Button>
      {open ? (
        <dialog
          ref={ref}
          className="scan-receipt-dialog"
          aria-label="Visit receipt"
          onCancel={(event) => {
            event.preventDefault();
            finish();
          }}
        >
          <ReceiptOffer expiresAt={expiresAt} onClose={finish} />
        </dialog>
      ) : null}
    </>
  );
}
