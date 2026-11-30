import { Power } from 'lucide-react';
import { useState } from 'react';
import { useSaveSettings } from '@/web/admin/settings/queries.ts';
import { Button, toast, TypedConfirmDialog } from '@/web/ui/index.ts';

/** The platform `ai.enabled` setting: typed confirm to turn off, one click to turn on. */
export function KillSwitch({ on }: { on: boolean }) {
  const save = useSaveSettings('platform');
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface p-4">
      <b className="text-sm text-fg-strong">{on ? 'Assistant is on' : 'Assistant is off'}</b>
      {on ? (
        <Button variant="outline" onClick={() => setOpen(true)}>
          <Power aria-hidden />
          Turn off
        </Button>
      ) : (
        <Button
          disabled={save.isPending}
          onClick={() =>
            save.mutate(
              { 'ai.enabled': true },
              { onError: (error) => toast.error(error, 'Could not turn on the assistant') },
            )
          }
        >
          <Power aria-hidden />
          Turn on
        </Button>
      )}
      <TypedConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title="Turn off assistant"
        word="assistant"
        confirmLabel="Turn off"
        description="New runs stop for every org. Runs in progress stop and are not charged."
        onConfirm={() => save.mutateAsync({ 'ai.enabled': false })}
      />
    </div>
  );
}
