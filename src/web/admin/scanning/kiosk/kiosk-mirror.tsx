import type { KioskStatus } from '@/shared/contracts/scan-kiosk.ts';
import { WalletArt } from '@/web/ui/art/index.ts';
import { Card, CardBody, CardHeader } from '@/web/ui/index.ts';
import './kiosk-mirror.css';
import { buddyLook, type KioskChipKey, mirrorName } from './kiosk-state.ts';

const LIVE: readonly KioskChipKey[] = ['online', 'paused', 'closed'];

/** What the kiosk shows: a small screen with the buddy and the state's name, never a guest's name or input. */
export function KioskMirror({
  state,
  screen,
}: {
  state: KioskChipKey;
  /** Undefined until the first status lands. */
  screen: KioskStatus['screen'] | undefined;
}) {
  const live = LIVE.includes(state);
  const look = buddyLook(live ? (state === 'paused' ? 'paused' : screen) : 'closed');
  return (
    <Card data-testid="kiosk-mirror" data-tour="lobby-now">
      <CardHeader title="Now" />
      <CardBody>
        <div
          className={`kiosk-screen flex items-center gap-4 rounded-xl px-4 py-3 ${live ? '' : 'bg-surface-sunken text-fg-muted'}`}
          data-live={live}
        >
          <span aria-hidden className="shrink-0">
            <WalletArt state="login" size="sm" mood={look.mood} still />
          </span>
          <div className="min-w-0">
            <p className="truncate text-xl font-semibold" aria-live="polite">
              {mirrorName(state, screen)}
            </p>
            <p className="text-xs opacity-75">{live ? 'Live · no names' : 'Not live'}</p>
          </div>
        </div>
      </CardBody>
    </Card>
  );
}
