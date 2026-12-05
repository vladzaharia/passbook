import { useState } from 'react';
import { Button, ConfirmDialog, toast } from '../../../ui/index.ts';
import { usePassActions } from '../api.ts';

/** Discards a squatted Apple personalization: the holder gets a new pass under a new serial. */
export function ResetPersonalization({ passId }: { passId: string }) {
  const [open, setOpen] = useState(false);
  const { resetPersonalization } = usePassActions(passId);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        Reset personalization
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title="Reset personalization?"
        description="The old pass stops working. The holder is emailed a new one to personalize."
        confirmLabel="Reset"
        destructive
        onConfirm={async () => {
          await resetPersonalization.mutateAsync();
          toast.success('New pass sent');
        }}
      />
    </>
  );
}
