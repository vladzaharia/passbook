import { lazy, type ReactNode, Suspense } from 'react';
import { HostedCard, type HostedLock } from '../../ui/hosted-card.tsx';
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
  lineError,
  lock,
  footer,
  children,
}: {
  testId?: string;
  state: string;
  title: string;
  lede?: ReactNode;
  scene?: 'peek' | 'wave';
  lineError?: string | undefined;
  lock?: HostedLock | undefined;
  footer?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="scan-stage" data-testid={testId}>
      <HostedCard
        size="stage"
        inline
        state={state}
        title={title}
        lede={lede}
        lineError={lineError}
        lock={lock}
        footer={footer}
        scene={
          <Suspense fallback={null}>
            <StageScene scene={scene ?? 'peek'} />
          </Suspense>
        }
      >
        {children}
      </HostedCard>
    </div>
  );
}
