import { useLayoutEffect, useRef, useState } from 'react';
import { Button } from '../../../ui/button.tsx';
import type { ScanApi } from '../../api/scan-api.ts';
import { useReceiptDeadline } from '../../profile/receipt-offer.tsx';
import { ProfileReview } from './profile-review.tsx';

export function OptionalDetails({
  api,
  hold,
  scanId,
  expiresAt,
}: {
  api: ScanApi;
  hold: () => void;
  scanId: string;
  expiresAt: number;
}) {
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
  if (!open)
    return (
      <Button
        variant="outline"
        aria-haspopup="dialog"
        onClick={() => {
          hold();
          setOpen(true);
        }}
      >
        Shared details
      </Button>
    );
  return (
    <dialog
      ref={ref}
      className="scan-receipt-dialog"
      aria-label="Shared details"
      onCancel={(event) => {
        event.preventDefault();
        finish();
      }}
    >
      <ProfileReview api={api} attemptId={scanId} optional onFinish={finish} />
    </dialog>
  );
}
