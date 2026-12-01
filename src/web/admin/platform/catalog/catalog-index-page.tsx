import { Link, useNavigate } from '@tanstack/react-router';
import { Plus } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardBody,
  detailError,
  PageHeader,
  SkeletonRows,
  toast,
} from '@/web/ui/index.ts';
import { STATUS_LABEL, useCatalogVersions, useCreateDraft } from './queries.ts';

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
        <SkeletonRows label="Loading versions" />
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
  const open = (version: number) =>
    void navigate({
      to: '/admin/platform/catalog/$versionId',
      params: { versionId: String(version) },
    });
  return (
    <>
      <PageHeader
        title="Plans"
        breadcrumbs={CRUMBS}
        actions={
          draft ? (
            <Button onClick={() => open(draft.version)}>Open draft</Button>
          ) : (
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
          )
        }
      />
      <Card>
        <CardBody>
          <ul className="flex flex-col gap-2">
            {items.map((v) => (
              <li key={v.version} className="flex items-center gap-3">
                <Link
                  to="/admin/platform/catalog/$versionId"
                  params={{ versionId: String(v.version) }}
                >
                  Version {v.version}
                </Link>
                <Badge tone={v.status === 'draft' ? 'warning' : 'neutral'}>
                  {STATUS_LABEL[v.status] ?? v.status}
                </Badge>
              </li>
            ))}
          </ul>
        </CardBody>
      </Card>
    </>
  );
}
