import type { AssistantRun } from '@/shared/contracts/assistant.ts';
import type { PassView } from '@/shared/pass-view/index.ts';
import { AI_CHANGE } from '../../../shared/copy/assistant-ui.ts';
import { PassCardStage } from '../../pass-card/index.tsx';
import { Skeleton } from '../../ui/index.ts';
import { PassPreview } from '../passes/pass-preview.tsx';
import { useTemplatePreview } from '../templates/api.ts';
import { changeRows } from './change-diff.ts';
import { ChangeList } from './change-parts.tsx';

const CARD = 'mx-auto w-full max-w-[11rem]';

function Side({ caption, children }: { caption: string; children: React.ReactNode }) {
  return (
    <figure className="m-0 flex min-w-0 flex-col items-center gap-2">
      {children}
      <figcaption className="text-xs font-medium uppercase tracking-wide text-fg-muted">
        {caption}
      </figcaption>
    </figure>
  );
}

/** The template as it is beside the card the change would make, and the parts it touches. */
export function ChangeCompare({
  run,
  templateId,
  orgId,
}: {
  run: AssistantRun;
  templateId: string;
  orgId: string;
}) {
  const proposal = run.proposal?.kind === 'template' ? run.proposal : null;
  const before = useTemplatePreview(templateId, orgId, proposal?.baseVersion);
  const rows = changeRows(proposal?.ops ?? []);
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 rounded-lg border border-border bg-surface-sunken p-3">
        <Side caption={AI_CHANGE.before}>
          {before.data ? (
            <PassPreview
              still
              className={CARD}
              passJson={before.data.passJson}
              assetBaseUrl={before.data.assetBaseUrl}
              assetNames={before.data.assetNames}
            />
          ) : (
            <Skeleton aria-hidden className={`${CARD} aspect-[320/420] rounded-xl`} />
          )}
        </Side>
        <Side caption={AI_CHANGE.after}>
          {run.preview ? (
            <PassCardStage
              tilt={false}
              glow={false}
              view={run.preview as unknown as PassView}
              face="front"
              className={CARD}
            />
          ) : (
            <Skeleton aria-hidden className={`${CARD} aspect-[320/420] rounded-xl`} />
          )}
        </Side>
      </div>
      <ChangeList rows={rows} />
    </div>
  );
}
