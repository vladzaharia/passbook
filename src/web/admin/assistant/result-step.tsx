import { Link } from '@tanstack/react-router';
import {
  FlaskConical,
  ImageIcon,
  Layers,
  ListChecks,
  Rocket,
  Smartphone,
  Sparkles,
} from 'lucide-react';
import type { AssistantRun } from '@/shared/contracts/assistant.ts';
import { AI_UI, aiLeft, aiUsed } from '../../../shared/copy/assistant-ui.ts';
import { Button, Skeleton, type WizardFrameReview } from '../../ui/index.ts';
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

export type StepId = 'describe' | 'build' | 'review';

const ICONS: Record<string, typeof Layers> = { Blueprint: Layers, Fields: ListChecks };

/**
 * Step 3 as a review (the band ids are keys only: no band offers Edit, the run is not editable): the made pass, a band each for the template, its fields and its look, and
 * what the run cost. The template already exists in Test; Release opens it.
 */
export function resultReview({
  run,
  orgId,
  left,
}: {
  run: AssistantRun;
  orgId: string;
  left: number | null;
}): Omit<WizardFrameReview<StepId>, 'onEdit' | 'step'> {
  const templateId = run.result?.templateId ?? run.resultTemplateId;
  const testPassId = run.result?.testPassId ?? null;
  const rows = run.summary ?? [];
  const rowOf = (r: { label: string; value: string }) => ({
    icon: ICONS[r.label] ?? ImageIcon,
    title: r.label,
    line: r.value,
  });
  const blueprint = rows.filter((r) => r.label === 'Blueprint');
  const fields = rows.filter((r) => r.label === 'Fields');
  const look = rows.filter((r) => !['Blueprint', 'Fields', 'Credits'].includes(r.label));
  const links = templateId ? (
    <span className="inline-flex flex-wrap items-center gap-2">
      {testPassId ? (
        <Button asChild size="sm" variant="outline" iconStart={<Smartphone aria-hidden />}>
          <Link to="/admin/o/$orgId/passes/$passId" params={{ orgId, passId: testPassId }}>
            {AI_UI.openTestPass}
          </Link>
        </Button>
      ) : null}
      <Button asChild size="sm" variant="outline" iconStart={<Rocket aria-hidden />}>
        <Link to="/admin/o/$orgId/templates/$templateId" params={{ orgId, templateId }}>
          {AI_UI.release}
        </Link>
      </Button>
    </span>
  ) : undefined;
  return {
    preview: templateId ? (
      <div className={run.preview ? 'min-[1024px]:hidden' : undefined}>
        <PassPreviewPair templateId={templateId} orgId={orgId} />
      </div>
    ) : undefined,
    sections: [
      {
        id: 'build',
        title: 'Template',
        edit: false,
        rows: [
          ...blueprint.map(rowOf),
          { icon: FlaskConical, title: AI_UI.madeInTest, meta: links },
        ],
      },
      ...(fields.length
        ? [
            {
              id: 'describe' as const,
              title: 'Fields',
              edit: false as const,
              rows: fields.map(rowOf),
            },
          ]
        : []),
      ...(look.length
        ? [{ id: 'review' as const, title: 'Look', edit: false as const, rows: look.map(rowOf) }]
        : []),
    ],
    consequences: [
      {
        icon: Sparkles,
        text: `${aiUsed(run.credits.charged)}.${left !== null ? ` ${aiLeft(left)}.` : ''}`,
      },
    ],
  };
}
