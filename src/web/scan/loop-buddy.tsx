import { Buddy } from '../ui/art/buddy.tsx';
import type { useTagUi } from './assign/use-tag-ui.tsx';
import { feelOf } from './help/requester.ts';
import type { useScanMachine } from './machine/use-scan-machine.ts';

type Asking = { stage: Parameters<typeof feelOf>[0] } | null | undefined;

/** The scanner's buddy, posed by the verdict, a held help request or a tag flow. */
export function LoopBuddy({
  view,
  asking,
  tags,
}: {
  view: ReturnType<typeof useScanMachine>['view'];
  asking: Asking;
  tags: Pick<ReturnType<typeof useTagUi>, 'pose' | 'prop'>;
}) {
  return (
    <Buddy
      key={view.buddy.key}
      scene="scan"
      size="xl-scan"
      mood={
        (asking && feelOf(asking.stage)) ||
        (view.buddy.mood === 'neutral' ? 'flat' : view.buddy.mood)
      }
      pose={tags.pose ?? view.buddy.pose}
      {...(tags.prop ? { prop: tags.prop } : {})}
      beat={view.buddy.beat ?? undefined}
      card={view.buddy.card}
      immediate
    />
  );
}
