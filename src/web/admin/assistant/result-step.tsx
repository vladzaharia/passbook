import { Link } from '@tanstack/react-router';
import { FlaskConical, Rocket, Smartphone } from 'lucide-react';
import type { AssistantRun } from '@/shared/contracts/assistant.ts';
import { AI_UI } from '../../../shared/copy/assistant-ui.ts';
import { Badge, Buddy, Button, CreditChip, Skeleton } from '../../ui/index.ts';
import { PassPreview } from '../passes/pass-preview.tsx';
import { useTemplatePreview } from '../templates/api.ts';

/** The made pass, front and back side by side. */
export function PassPreviewPair({ templateId, orgId }: { templateId: string; orgId: string }) {
  const preview = useTemplatePreview(templateId, orgId);
  const data = preview.data;
  return (
    <div className="grid grid-cols-2 gap-4 rounded-lg border border-border bg-surface-sunken p-4 max-sm:grid-cols-1">
      {(['front', 'back'] as const).map((face) => (
        <figure key={face} className="m-0 flex flex-col items-center gap-2">
          {data ? (
            <PassPreview
              passJson={data.passJson}
              assetBaseUrl={data.assetBaseUrl}
              assetNames={data.assetNames}
              face={face}
              still
            />
          ) : (
            <Skeleton className="aspect-[320/420] w-full max-w-xs rounded-xl" />
          )}
          <figcaption className="text-xs font-medium uppercase tracking-wide text-fg-muted">
            {face === 'front' ? AI_UI.front : AI_UI.back}
          </figcaption>
        </figure>
      ))}
    </div>
  );
}

/** Step 3: the pass, where it was made, and Release. */
export function ResultStep({
  run,
  orgId,
  left,
  limit,
}: {
  run: AssistantRun;
  orgId: string;
  left: number | null;
  limit: number | null;
}) {
  const templateId = run.result?.templateId ?? run.resultTemplateId;
  const testPassId = run.result?.testPassId ?? null;
  const rows = run.summary ?? [];
  return (
    <div className="flex flex-col gap-5">
      <div data-art-host="" className="wl-buddy-room relative w-fit pt-1 [--wl-buddy-room:3.5rem]">
        <Buddy size="sm" at="start" mood="happy" scene="cheer" />
        <CreditChip used={run.credits.charged} left={left} limit={limit} />
      </div>
      {templateId ? (
        <div className={run.preview ? 'min-[1024px]:hidden' : undefined}>
          <PassPreviewPair templateId={templateId} orgId={orgId} />
        </div>
      ) : null}
      {rows.length > 0 ? (
        <dl
          aria-label={AI_UI.summary}
          className="m-0 grid grid-cols-[minmax(6rem,max-content)_1fr] gap-x-4 gap-y-2 rounded-lg border border-border bg-surface-raised p-4 text-sm"
        >
          {rows.map((row) => (
            <div key={row.label} className="contents">
              <dt className="text-fg-muted">{row.label}</dt>
              <dd className="m-0 min-w-0 break-words text-fg-strong">{row.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-warning-border bg-warning-subtle p-3">
        <Badge tone="warning">
          <FlaskConical aria-hidden />
          Test
        </Badge>
        <span className="me-auto text-sm text-fg-strong">{AI_UI.madeInTest}</span>
        {templateId ? (
          <>
            {testPassId ? (
              <Button asChild variant="outline" iconStart={<Smartphone aria-hidden />}>
                <Link to="/admin/o/$orgId/passes/$passId" params={{ orgId, passId: testPassId }}>
                  {AI_UI.openTestPass}
                </Link>
              </Button>
            ) : null}
            <Button asChild variant="outline" iconStart={<Rocket aria-hidden />}>
              <Link to="/admin/o/$orgId/templates/$templateId" params={{ orgId, templateId }}>
                {AI_UI.release}
              </Link>
            </Button>
          </>
        ) : null}
      </div>
    </div>
  );
}
