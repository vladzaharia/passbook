import type { KioskStatus } from '@/shared/contracts/scan-kiosk.ts';
import { Buddy } from '@/web/ui/art/index.ts';
import { Card, CardBody, CardHeader } from '@/web/ui/index.ts';
import { buddyLook, SCREEN_NAME } from './kiosk-state.ts';

/** What the kiosk is showing: the screen's name and the buddy, never a guest's name or input. */
export function KioskMirror({
  screen,
  live,
}: {
  /** Undefined until the first status lands. */
  screen: KioskStatus['screen'] | undefined;
  /** The kiosk is paired, on and reachable: otherwise the last state is not claimed. */
  live: boolean;
}) {
  const look = buddyLook(live ? screen : null);
  const name = live && screen ? SCREEN_NAME[screen] : 'No screen';
  return (
    <section
      aria-label="Now"
      data-art-host=""
      className="relative mt-[4.5rem] min-w-0"
      data-testid="kiosk-mirror"
    >
      <div aria-hidden className="relative h-0 w-full">
        <Buddy
          at="end"
          size="sm"
          mood={look.mood}
          {...(look.scene ? { scene: look.scene } : {})}
          key={live ? (screen ?? 'none') : 'off'}
        />
      </div>
      <Card>
        <CardHeader title="Now" />
        <CardBody className="flex min-h-20 items-center">
          <p className="text-2xl font-semibold text-fg-strong" aria-live="polite">
            {name}
          </p>
        </CardBody>
      </Card>
    </section>
  );
}
