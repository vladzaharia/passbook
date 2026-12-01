import { useState } from 'react';
import { Button } from '@/web/ui/index.ts';
import type { MatrixPlan } from './matrix-model.ts';
import { PublishDialog } from './publish-dialog.tsx';
import { usePublishStatus } from './publish-queries.ts';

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

/** The run a version already started: Publishing while it runs, Resume publish after it failed. Nothing when done or never run. */
export function ResumeSlot({ version, plans }: { version: number; plans: readonly MatrixPlan[] }) {
  const [open, setOpen] = useState(false);
  const { data: run } = usePublishStatus(version, true);
  if (!run || run.kind !== 'publish' || run.status === 'done') return null;
  return (
    <>
      <Button
        variant={run.status === 'failed' ? 'primary' : 'outline'}
        onClick={() => setOpen(true)}
      >
        {run.status === 'failed' ? 'Resume publish' : 'Publishing…'}
      </Button>
      <PublishDialog resume version={version} plans={plans} open={open} onOpenChange={setOpen} />
    </>
  );
}
