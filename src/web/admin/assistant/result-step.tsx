import { Link } from '@tanstack/react-router';
import { FlaskConical, Rocket, Smartphone, Sparkles } from 'lucide-react';
import type { AssistantRun } from '@/shared/contracts/assistant.ts';
import { AI_UI } from '../../../shared/copy/assistant-ui.ts';
import {
  Badge,
  Buddy,
  Button,
  Skeleton,
  WizardReview,
  type WizardReviewSection,
} from '../../ui/index.ts';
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
  const items = (list: typeof rows) => list.map(({ label, value }) => ({ label, value }));
  const bands: WizardReviewSection[] = [
    {
      id: 'template',
      title: AI_UI.bands.template,
      items: items(rows.filter((r) => r.label === 'Blueprint')),
      edit: false as const,
    },
    {
      id: 'fields',
      title: AI_UI.bands.fields,
      items: items(rows.filter((r) => r.label !== 'Blueprint' && r.label !== 'Credits')),
      edit: false as const,
    },
  ].filter((band) => band.items.length > 0);
  return (
    <div className="flex flex-col gap-5">
      <div data-art-host="" className="wl-buddy-room relative w-fit pt-1 [--wl-buddy-room:3.5rem]">
        <Buddy size="sm" at="start" mood="happy" scene="cheer" />
      </div>
      <WizardReview
        level={3}
        sections={bands}
        onEdit={() => undefined}
        preview={
          templateId ? (
            <div className={run.preview ? 'min-[1024px]:hidden' : undefined}>
              <PassPreviewPair templateId={templateId} orgId={orgId} />
            </div>
          ) : undefined
        }
        consequences={[
          { icon: FlaskConical, text: AI_UI.madeInTest },
          { icon: Sparkles, text: AI_UI.creditsUsed(run.credits.charged, left, limit) },
        ]}
      />
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-warning-border bg-warning-subtle p-3">
        <Badge tone="warning">
          <FlaskConical aria-hidden />
          Test
        </Badge>
        <span className="me-auto" />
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
