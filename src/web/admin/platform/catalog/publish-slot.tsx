import { useState } from 'react';
import { Button } from '@/web/ui/index.ts';
import type { MatrixPlan } from './matrix-model.ts';
import { PublishDialog } from './publish-dialog.tsx';

/** Publish in the header of a draft: enabled once everything is saved and the stored draft has no error. */
export function PublishSlot({
  version,
  plans,
  blocked,
  dirty,
}: {
  version: number;
  plans: readonly MatrixPlan[];
  blocked: boolean;
  dirty: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button disabled={blocked || dirty} onClick={() => setOpen(true)}>
        Publish
      </Button>
      <PublishDialog version={version} plans={plans} open={open} onOpenChange={setOpen} />
    </>
  );
}
