import { useNavigate } from '@tanstack/react-router';
import { Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { ApiError } from '@/web/lib/errors.ts';
import { Badge, Button, detailError, PageHeader, QueryFailed, toast } from '@/web/ui/index.ts';
import { MatrixEditor } from './matrix-editor.tsx';
import { matrixPlans } from './matrix-model.ts';
import { MatrixSkeleton } from './matrix-states.tsx';
import { HoldSlot, PublishSlot, ResumeSlot } from './publish-slot.tsx';
import { STATUS_LABEL, useCatalogVersion, useCatalogVersions, useCreateDraft } from './queries.ts';

const NO_SUCH_VERSION = new ApiError({
  status: 404,
  code: 'not_found',
  detail: 'Version not found.',
});

/** The Features tab of a catalog version: every feature by plan, editable while it is a draft. */
export function CatalogFeaturesPage({ versionId }: { versionId: number }) {
  const navigate = useNavigate();
  const version = useCatalogVersion(Number.isInteger(versionId) ? versionId : undefined);
  const versions = useCatalogVersions();
  const create = useCreateDraft();
  const [blocked, setBlocked] = useState(false);
  const [dirty, setDirty] = useState(false);
  // A draft starts as a copy of the latest published version.
  const baseId = versions.data?.items.find((v) => v.status === 'published')?.version;
  const base = useCatalogVersion(baseId);
  const draft = version.data;
  const hasDraft = versions.data?.items.some((v) => v.status === 'draft') ?? true;
  const crumbs = useMemo(
    () => [{ label: 'Plans', to: '/admin/platform/catalog' }, { label: `Version ${versionId}` }],
    [versionId],
  );
  const header = <PageHeader title="Features" breadcrumbs={crumbs} />;
  if (!Number.isInteger(versionId))
    return detailError(
      { error: NO_SUCH_VERSION, refetch: () => undefined },
      { header, entity: 'version', to: '/admin/platform/catalog' },
    );
  if (version.isError)
    return detailError(version, { header, entity: 'version', to: '/admin/platform/catalog' });
  if (!draft)
    return (
      <>
        {header}
        <MatrixSkeleton />
      </>
    );
  const isDraft = draft.status === 'draft';
  return (
    <>
      <PageHeader
        title="Features"
        breadcrumbs={crumbs}
        meta={
          <>
            <Badge tone={isDraft ? 'warning' : 'neutral'}>
              {STATUS_LABEL[draft.status] ?? draft.status}
            </Badge>
            {baseId !== undefined && isDraft ? <span>Based on version {baseId}</span> : null}
          </>
        }
        actions={
          isDraft ? (
            <>
              <HoldSlot version={draft.version} />
              <PublishSlot
                version={draft.version}
                plans={matrixPlans(draft)}
                blocked={blocked}
                dirty={dirty}
              />
            </>
          ) : (
            <>
              <ResumeSlot version={draft.version} plans={matrixPlans(draft)} />
              {hasDraft ? null : (
                <Button
                  iconStart={<Plus aria-hidden />}
                  loading={create.isPending}
                  onClick={() =>
                    create.mutate(undefined, {
                      onSuccess: (d) =>
                        void navigate({
                          to: '/admin/platform/catalog/$versionId',
                          params: { versionId: String(d.version) },
                        }),
                      onError: (cause) => toast.error(cause, 'Could not start a draft'),
                    })
                  }
                >
                  New draft
                </Button>
              )}
            </>
          )
        }
      />
      {base.isError && isDraft ? (
        <QueryFailed
          error={base.error}
          subject="the published version"
          onRetry={base.refetch}
          compact
        />
      ) : (
        <MatrixEditor
          key={draft.version}
          draft={draft}
          base={base.data}
          onBlocked={setBlocked}
          onDirty={setDirty}
        />
      )}
    </>
  );
}
