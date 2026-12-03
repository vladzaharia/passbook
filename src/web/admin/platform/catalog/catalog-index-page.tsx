import { useNavigate } from '@tanstack/react-router';
import { Plus } from 'lucide-react';
import { Button, detailError, PageHeader, Skeleton, StateView, toast } from '@/web/ui/index.ts';
import { DraftCard, EarlierVersions, LiveCard } from './catalog-index-cards.tsx';
import { useCatalogVersions, useCreateDraft } from './queries.ts';

const CRUMBS = [{ label: 'Plans' }];

/** The catalog's versions, newest first; one draft at a time. */
export function CatalogIndexPage() {
  const navigate = useNavigate();
  const versions = useCatalogVersions();
  const create = useCreateDraft();
  if (versions.isPending)
    return (
      <>
        <PageHeader title="Plans" breadcrumbs={CRUMBS} />
        <div role="status" className="flex flex-col gap-6">
          <span className="sr-only">Loading versions</span>
          <Skeleton className="h-40" />
          <Skeleton className="h-24" />
        </div>
      </>
    );
  if (versions.isError)
    return detailError(versions, {
      header: <PageHeader title="Plans" breadcrumbs={CRUMBS} />,
      entity: 'version',
      to: '/admin/platform/catalog',
    });
  const items = versions.data.items;
  const draft = items.find((v) => v.status === 'draft');
  const published = items.filter((v) => v.status !== 'draft').sort((a, b) => b.version - a.version);
  const live = published.find((v) => v.status === 'published');
  const earlier = published.filter((v) => v !== live);
  const open = (version: number) =>
    void navigate({
      to: '/admin/platform/catalog/$versionId',
      params: { versionId: String(version) },
    });
  const newDraft = (
    <Button
      iconStart={<Plus />}
      loading={create.isPending}
      onClick={() =>
        create.mutate(undefined, {
          onSuccess: (d) => open(d.version),
          onError: (cause) => toast.error(cause, 'Could not start a draft'),
        })
      }
    >
      New draft
    </Button>
  );
  return (
    <>
      <PageHeader
        title="Plans"
        breadcrumbs={CRUMBS}
        {...(items.length === 0
          ? {}
          : {
              actions: draft ? (
                <Button onClick={() => open(draft.version)}>Open draft</Button>
              ) : (
                newDraft
              ),
            })}
      />
      {items.length === 0 ? (
        <StateView size="panel" art="wallet" title="No versions yet." action={newDraft} />
      ) : (
        <div className="flex flex-col gap-6">
          {draft ? <DraftCard item={draft} /> : null}
          {live ? <LiveCard item={live} /> : null}
          {earlier.length > 0 ? <EarlierVersions items={earlier} /> : null}
        </div>
      )}
    </>
  );
}
