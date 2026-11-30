import type { PassView } from '@/shared/pass-view/index.ts';
import { AI_UI } from '../../../shared/copy/assistant-ui.ts';
import { PassCardStage } from '../../pass-card/index.tsx';
import { Skeleton } from '../../ui/index.ts';

/** The run's draft as a card; a card-shaped slot until the first valid draft arrives. */
export function RunPreview({ preview }: { preview: Record<string, unknown> | null }) {
  if (!preview) {
    return (
      <Skeleton
        aria-hidden
        className="mx-auto aspect-[320/420] w-full max-w-xs rounded-xl motion-safe:animate-pulse"
      />
    );
  }
  return (
    <figure aria-label={AI_UI.preview} className="m-0">
      <PassCardStage
        view={preview as unknown as PassView}
        face="front"
        tilt
        glow
        className="mx-auto w-full max-w-xs"
      />
    </figure>
  );
}
