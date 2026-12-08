import { lazy, type ReactNode, Suspense } from 'react';
import type { BuddyScene, WalletMood } from '../../ui/art/index.ts';
import { HostedCard, type HostedLock } from '../../ui/hosted-card.tsx';
import { ScanLockup } from './scan-lockup.tsx';
import './scan-boot.css';

const StageScene = lazy(() => import('./stage-scene.tsx'));

/**
 * Pairing, joining and staff sign-in: the hosted card at the stage size on the card layer, with
 * the buddy on its edge. `lineError` and `lock` are the card's own refusal and lockout.
 */
export function StageCard({
  testId,
  state,
  title,
  lede,
  scene,
  mood,
  lineError,
  lock,
  footer,
  children,
}: {
  testId?: string;
  state: string;
  title: string;
  lede?: ReactNode;
  scene?: BuddyScene;
  mood?: WalletMood;
  lineError?: string | undefined;
  lock?: HostedLock | undefined;
  footer?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="scan-stage" data-testid={testId}>
      <HostedCard
        size="stage"
        brand={<ScanLockup layout="auto" />}
        inline
        state={state}
        title={title}
        lede={lede}
        lineError={lineError}
        lock={lock}
        footer={footer}
        scene={
          <Suspense fallback={null}>
            <StageScene scene={scene ?? 'peek'} {...(mood ? { mood } : {})} />
          </Suspense>
        }
      >
        {children}
      </HostedCard>
    </div>
  );
}
