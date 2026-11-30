import type { ReleaseDiffValue } from '@/shared/contracts/template-release-flow.ts';
import { formatDateTime } from '../../lib/format.ts';
import { CopyKeyValue, type KeyValueItem, Sheet, SheetContent, Skeleton } from '../../ui/index.ts';
import { QueryFailed } from '../../ui/query-failed.tsx';
import { useReleasePlan } from './releases/flow-api.ts';
import { ReleaseDiff } from './releases/release-diff.tsx';
import type { VersionReleases } from './releases/version-info.ts';

const MODE_NAME = { live: 'Live', test: 'Test' } as const;

export type SheetKind = 'compare' | 'details';

interface Props {
  kind: SheetKind;
  templateId: string;
  /** The version's hash and when it was saved. */
  version: { version: string; createdAt: number };
  /** "v8": the short names. */
  name: (hash: string) => string;
  info: VersionReleases | null;
  onClose: () => void;
}

function Compare({ templateId, version, name, info }: Omit<Props, 'kind' | 'onClose'>) {
  const orgId = info?.orgId ?? '';
  const mode = info?.mode ?? 'live';
  const base = mode === 'test' ? info?.test : info?.live;
  const plan = useReleasePlan(templateId, orgId, version.version, [mode]);
  const image = (v: Extract<ReleaseDiffValue, { type: 'image' }>) =>
    `/api/v1/templates/${encodeURIComponent(templateId)}/versions/${encodeURIComponent(v.version)}/assets/${encodeURIComponent(v.asset)}?orgId=${encodeURIComponent(orgId)}`;
  if (plan.isError)
    return (
      <QueryFailed compact subject="changes" error={plan.error} onRetry={() => plan.refetch()} />
    );
  if (!plan.data)
    return (
      <div role="status" aria-busy className="grid gap-3">
        <span className="sr-only">Loading changes</span>
        <Skeleton className="h-6 w-40" />
        <Skeleton className="h-24 w-full" />
      </div>
    );
  return (
    <div className="grid gap-4">
      <p className="text-sm text-fg-muted">
        {name(version.version)} against {base ? name(base) : MODE_NAME[mode]} ({MODE_NAME[mode]})
      </p>
      <ReleaseDiff groups={plan.data.diff} image={image} />
    </div>
  );
}

function Details({ version, info }: Pick<Props, 'version' | 'info'>) {
  const release = info?.releaseOf.get(version.version);
  const items: KeyValueItem[] = [
    { label: 'Version', value: version.version, copy: true },
    { label: 'Saved', value: formatDateTime(version.createdAt), mono: false },
    ...(release
      ? [
          { label: 'Released', value: formatDateTime(release.createdAt), mono: false },
          ...(release.action === 'rollback'
            ? [{ label: 'Release', value: 'Restored', mono: false }]
            : []),
          ...(release.createdBy !== null
            ? [
                {
                  label: 'Released by',
                  value: release.createdByName ?? 'Someone',
                  mono: false,
                },
              ]
            : []),
          { label: 'Generation', value: release.generation },
          { label: 'Candidate', value: release.candidateHash, copy: true },
        ]
      : []),
    ...(info?.selfApproved.has(version.version)
      ? [{ label: 'Approval', value: 'Self-approved', mono: false }]
      : []),
  ];
  return <CopyKeyValue items={items} />;
}

/** One version's side sheet: what it changes against Live, or its raw ids. */
export default function VersionSheet({ kind, onClose, ...rest }: Props) {
  const title = `${rest.name(rest.version.version)} ${kind === 'compare' ? 'changes' : 'details'}`;
  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent title={title} side="right" className="sm:w-[26rem]">
        <div className="p-4">
          {kind === 'compare' ? <Compare {...rest} /> : <Details {...rest} />}
        </div>
      </SheetContent>
    </Sheet>
  );
}
