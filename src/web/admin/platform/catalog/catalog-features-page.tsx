import { useMemo } from 'react';
import { Badge, detailError, PageHeader, SkeletonRows } from '@/web/ui/index.ts';
import { buildMatrix } from './matrix-model.ts';
import { useCatalogVersion, useCatalogVersions } from './queries.ts';

/** The Features tab of a catalog version: every feature by plan. */
export function CatalogFeaturesPage({ versionId }: { versionId: number }) {
  const version = useCatalogVersion(Number.isInteger(versionId) ? versionId : undefined);
  const versions = useCatalogVersions();
  // A draft starts as a copy of the latest published version.
  const baseId = versions.data?.items.find((v) => v.status === 'published')?.version;
  const base = useCatalogVersion(baseId);
  const draft = version.data;
  const matrix = useMemo(
    () => (draft ? buildMatrix({ draft, base: base.data }) : undefined),
    [draft, base.data],
  );
  const crumbs = [
    { label: 'Plans', to: '/admin/platform/catalog' },
    { label: `Version ${versionId}` },
  ];
  const header = <PageHeader title="Features" breadcrumbs={crumbs} />;
  if (version.isError)
    return detailError(version, { header, entity: 'version', to: '/admin/platform/catalog' });
  if (!draft || !matrix)
    return (
      <>
        {header}
        <SkeletonRows label="Loading features" />
      </>
    );
  return (
    <>
      <PageHeader
        title="Features"
        breadcrumbs={crumbs}
        meta={
          <>
            <Badge tone={draft.status === 'draft' ? 'warning' : 'neutral'}>{draft.status}</Badge>
            {baseId !== undefined && draft.status === 'draft' ? (
              <span>Based on version {baseId}</span>
            ) : null}
          </>
        }
      />
      <div className="overflow-x-auto">
        <table>
          <thead>
            <tr>
              <th scope="col">Feature</th>
              {matrix.plans.map((p) => (
                <th key={p.id} scope="col">
                  {p.name}
                </th>
              ))}
            </tr>
          </thead>
          {matrix.areas.map((a) => (
            <tbody key={a.title}>
              <tr>
                <th scope="rowgroup" colSpan={matrix.plans.length + 1}>
                  {a.title}
                </th>
              </tr>
              {a.rows.map((r) => (
                <tr key={r.key}>
                  <th scope="row">{r.label}</th>
                  {r.cells.map((c) => (
                    <td key={c.plan}>{c.text}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
    </>
  );
}
