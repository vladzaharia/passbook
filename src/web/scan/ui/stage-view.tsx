import { ClockArt, SignArt } from '../../ui/art/state-props.tsx';
import { StateView } from '../../ui/state-view.tsx';
import type { StageProps } from './stage.tsx';

/** The lazy half of `Stage`: StateView at the stage size, one look per kind (spec 3.3). */
export default function StageView({
  kind,
  title,
  line,
  action,
  secondary,
  onRetry,
  children,
}: Omit<StageProps, 'testId'>) {
  const common = { size: 'stage', title, line, secondary, heading: true, still: true } as const;
  if (kind === 'offline')
    return (
      <StateView {...common} state="failed" onRetry={onRetry} action={action}>
        {children}
      </StateView>
    );
  const picture =
    kind === 'closed' ? (
      <ClockArt size="sm" />
    ) : kind === 'paused' ? (
      <SignArt size="sm" />
    ) : undefined;
  return (
    <StateView
      {...common}
      state={kind === 'closed' ? 'closed' : kind === 'paused' ? 'paused' : 'no-access'}
      mood="flat"
      action={action}
      {...(picture ? { picture, scene: 'beat' as const } : {})}
      {...(kind === 'blocked' ? { art: 'lock' as const } : {})}
      {...(kind === 'ended' ? { art: 'wallet' as const, artState: 'expired' as const } : {})}
      {...(kind === 'plain' ? { art: 'wallet' as const, artState: 'lost' as const } : {})}
    >
      {children}
    </StateView>
  );
}
