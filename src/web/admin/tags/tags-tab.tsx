import { useNavigate } from '@tanstack/react-router';
import { lazy, Suspense, useState } from 'react';
import type { Tag } from '@/shared/contracts/nfc-tags.ts';
import { KEY_UI_COPY } from '@/shared/copy/tag-keying-ui.ts';
import { KEYSET_COPY } from '@/shared/copy/tag-keysets.ts';
import { TAG_COPY } from '@/shared/copy/tags.ts';
import { formatDateTime } from '@/web/lib/format.ts';
import { useMode } from '@/web/lib/mode.ts';
import { useOrgScope } from '@/web/lib/org-filter.tsx';
import type { DataColumnDef } from '@/web/ui/data-table-meta.ts';
import {
  Button,
  DataTable,
  FilterBar,
  LoadMore,
  SegmentedControl,
  SkeletonRows,
  StateView,
} from '@/web/ui/index.ts';
import { OrgChooser } from '@/web/ui/layout/org-chooser.tsx';
import { QueryFailed } from '@/web/ui/query-failed.tsx';
import type { ScanningSearch } from '../scanning/search.ts';
import { useTagList } from './api.ts';
import { BlankStock } from './blank-stock.tsx';
import { KindPill } from './enroll-result.tsx';
import { useAllDevices } from './key-api.ts';
import { KeyTagsButton } from './key-tags-dialog.tsx';
import { keyedOnText, RetireKeyedButton } from './keyed-on.tsx';
import { TagCode } from './tag-code.tsx';
import { WorksWithChip } from './tag-row.tsx';
import { TagSheet } from './tag-sheet.tsx';
import { StateBadge, TAG_STATE_FILTERS } from './tags-state.tsx';
import { tagName } from './words.ts';

const RecordDialog = lazy(() =>
  import('./records/record-dialog.tsx').then((m) => ({ default: m.RecordDialog })),
);
function OfflineRecords({ orgId }: { orgId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        Offline records
      </Button>
      {open ? (
        <Suspense fallback={<SkeletonRows label="Loading offline records" />}>
          <RecordDialog orgId={orgId} onClose={() => setOpen(false)} />
        </Suspense>
      ) : null}
    </>
  );
}

const KeysetsView = lazy(() =>
  import('../scanning/tags/keysets/keysets-view.tsx').then((m) => ({ default: m.KeysetsView })),
);

/**
 * Scanning > Tags: the org's tags in the current mode. Filter by state, search by name or code,
 * open one for its binding. Tags are assigned from a pass or a scanner, not here.
 */
export function TagsTab({ search }: { search: ScanningSearch }) {
  const scope = useOrgScope();
  const orgId = scope.orgId;
  const mode = useMode();
  if (!orgId) return <OrgChooser inline />;
  const canOperate = Boolean(scope.membership?.capabilities.includes('passes:operate'));
  const canManage = Boolean(scope.membership?.capabilities.includes('scanning:manage'));
  return (
    <TagsViews
      key={orgId}
      orgId={orgId}
      search={search}
      canIssue={mode === 'test' && !!scope.membership?.capabilities.includes('org:manage')}
      canManage={canManage}
      readOnly={!canOperate}
    />
  );
}

/** Tags, and TrueTag keys beside them: one more view of the same tab. */
function TagsViews({
  orgId,
  canIssue,
  search,
  canManage,
  readOnly,
}: {
  orgId: string;
  search: ScanningSearch;
  canIssue: boolean;
  canManage: boolean;
  readOnly: boolean;
}) {
  const navigate = useNavigate();
  const view = search.tagView ?? 'tags';
  const set = (patch: Partial<ScanningSearch>) =>
    void navigate({ to: '.', search: (prev) => ({ ...prev, ...patch }), replace: true });
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SegmentedControl
          label="Tags view"
          value={view}
          options={[
            { value: 'tags', label: KEYSET_COPY.tabs.tags },
            { value: 'keys', label: KEYSET_COPY.tabs.keys },
          ]}
          onValueChange={(next) =>
            set({
              tagView: next === 'keys' ? 'keys' : undefined,
              tag: undefined,
              keyset: undefined,
            })
          }
        />
        {canIssue ? <OfflineRecords orgId={orgId} /> : null}
      </div>
      {view === 'keys' ? (
        <Suspense fallback={<SkeletonRows label="Loading keys" />}>
          <KeysetsView
            orgId={orgId}
            canManage={canManage}
            open={search.keyset}
            onOpen={(keyset) => set({ keyset })}
          />
        </Suspense>
      ) : (
        <Inventory orgId={orgId} search={search} readOnly={readOnly} canManage={canManage} />
      )}
    </div>
  );
}

function Inventory({
  orgId,
  search,
  readOnly,
  canManage,
}: {
  orgId: string;
  search: ScanningSearch;
  readOnly: boolean;
  canManage: boolean;
}) {
  const navigate = useNavigate();
  const state = search.tagState;
  const [q, setQ] = useState(search.tagQ ?? '');
  const keyedBy = search.tagKeyedBy;
  const devices = useAllDevices(orgId);
  const keyedDevice = devices.data?.find((d) => d.id === keyedBy);
  const query = useTagList(orgId, state, search.tagQ, undefined, keyedBy);
  const set = (patch: Partial<ScanningSearch>) =>
    void navigate({ to: '.', search: (prev) => ({ ...prev, ...patch }), replace: true });
  const columns: DataColumnDef<Tag>[] = [
    {
      id: 'tag',
      header: 'Tag',
      cell: ({ row }) => (
        <button
          type="button"
          className="text-left underline-offset-2 hover:underline"
          onClick={() => set({ tag: row.original.id })}
        >
          <span className="text-fg-strong">{tagName(row.original)}</span>{' '}
          <TagCode hint={row.original.hint} className="text-xs text-fg-muted" />
        </button>
      ),
    },
    {
      id: 'kind',
      header: 'Kind',
      cell: ({ row }) => <KindPill assurance={row.original.assurance} />,
    },
    {
      id: 'person',
      header: 'Holder',
      cell: ({ row }) =>
        row.original.binding?.holderName ?? row.original.binding?.passTitle ?? null,
    },
    {
      id: 'works',
      header: 'Works with',
      cell: ({ row }) => <WorksWithChip tag={row.original} pass={false} />,
    },
    { id: 'state', header: 'Status', cell: ({ row }) => <StateBadge state={row.original.state} /> },
    {
      id: 'keyedOn',
      header: KEY_UI_COPY.keyedOn,
      cell: ({ row }) => {
        const text = keyedOnText(row.original);
        return text ? (
          <span title={text} className="line-clamp-2 whitespace-normal break-words">
            {text}
          </span>
        ) : null;
      },
    },
    {
      id: 'used',
      header: 'Last used',
      cell: ({ row }) => formatDateTime(row.original.lastSeenAt, TAG_COPY.neverUsed),
    },
  ];
  if (query.isError && !query.isFetchNextPageError) {
    return <QueryFailed error={query.error} subject="Tags" onRetry={() => query.refetch()} />;
  }
  const rows = query.data?.pages.flatMap((p) => p.items) ?? [];
  const filtered = Boolean(state || search.tagQ || keyedBy);
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 empty:hidden">
        <KeyTagsButton orgId={orgId} allowed={canManage} variant="primary" />
        {!readOnly ? <BlankStock orgId={orgId} /> : null}
        {canManage && keyedBy ? (
          <RetireKeyedButton
            orgId={orgId}
            deviceId={keyedBy}
            name={keyedDevice?.name ?? 'this device'}
          />
        ) : null}
      </div>
      <DataTable
        caption="Tags"
        data={rows}
        columns={columns}
        getRowId={(t) => t.id}
        loading={query.isPending}
        fetching={query.isFetching && !query.isPending}
        filtered={filtered}
        toolbar={
          <FilterBar
            search={{
              value: q,
              onChange: (value) => {
                setQ(value);
                set({ tagQ: value.trim() || undefined });
              },
              placeholder: TAG_COPY.inventory.search,
            }}
            filters={[
              {
                id: 'state',
                label: 'Status',
                value: state ?? 'any',
                defaultValue: 'any',
                options: TAG_STATE_FILTERS,
                onChange: (v) =>
                  set({ tagState: v === 'any' ? undefined : (v as ScanningSearch['tagState']) }),
              },
              {
                id: 'keyedBy',
                label: KEY_UI_COPY.keyedOn,
                value: keyedBy ?? 'any',
                defaultValue: 'any',
                options: [
                  { value: 'any', label: KEY_UI_COPY.filterAll },
                  ...(devices.data ?? []).map((d) => ({ value: d.id, label: d.name })),
                ],
                onChange: (v) => set({ tagKeyedBy: v === 'any' ? undefined : v }),
              },
            ]}
            onClear={() => {
              setQ('');
              set({ tagQ: undefined, tagState: undefined, tagKeyedBy: undefined });
            }}
          />
        }
        footer={
          <LoadMore query={query} shown={rows.length || undefined} noun={['tag', 'tags']} scoped />
        }
        empty={<StateView size="panel" art="badge" title={TAG_COPY.inventory.empty.headline} />}
      />
      {search.tag ? (
        <TagSheet
          key={search.tag}
          id={search.tag}
          readOnly={readOnly}
          inInventory={rows.some((tag) => tag.id === search.tag && tag.mode === 'test')}
          onClose={() => set({ tag: undefined })}
        />
      ) : null}
    </>
  );
}
