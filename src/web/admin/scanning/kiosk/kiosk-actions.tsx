import { Pause, Play, RotateCw } from 'lucide-react';
import { useState } from 'react';
import { pauseKioskConfirm, reloadKioskConfirm } from '@/web/lib/confirms-scanner.ts';
import { Button, ConfirmDialog, toast } from '@/web/ui/index.ts';
import { type KioskAction, useKioskControl } from './kiosk-api.ts';

/** Pause or Resume, and Reload. Without `scanning:manage` they show, disabled. */
export function KioskActions({
  sessionId,
  deviceId,
  name,
  paused,
  canManage,
  reachable,
}: {
  sessionId: string;
  deviceId: string;
  name: string;
  paused: boolean;
  canManage: boolean;
  /** Paired and not revoked or ended. */
  reachable: boolean;
}) {
  const control = useKioskControl(sessionId, deviceId);
  const [asking, setAsking] = useState<'pause' | 'reload'>();
  const off = !canManage || !reachable;
  const run = async (action: KioskAction, done: string) => {
    try {
      await control.mutateAsync(action);
      toast.success(done);
    } catch (error) {
      toast.error(error, `Could not ${action} ${name}`);
    }
  };
  const copy =
    asking === 'pause'
      ? pauseKioskConfirm(name)
      : asking === 'reload'
        ? reloadKioskConfirm(name)
        : null;
  return (
    <>
      {paused ? (
        <Button
          iconStart={<Play aria-hidden />}
          disabled={off || control.isPending}
          onClick={() => void run('resume', `${name} resumed`)}
        >
          Resume
        </Button>
      ) : (
        <Button
          variant="outline"
          iconStart={<Pause aria-hidden />}
          disabled={off}
          onClick={() => setAsking('pause')}
        >
          Pause
        </Button>
      )}
      <Button
        variant="outline"
        iconStart={<RotateCw aria-hidden />}
        disabled={off}
        onClick={() => setAsking('reload')}
      >
        Reload
      </Button>
      {copy ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setAsking(undefined)}
          title={copy.title}
          description={copy.description}
          confirmLabel={copy.confirmLabel}
          onConfirm={async () => {
            await control.mutateAsync(asking === 'pause' ? 'pause' : 'reload');
            toast.success(asking === 'pause' ? `${name} paused` : `${name} reloading`);
          }}
        />
      ) : null}
    </>
  );
}
