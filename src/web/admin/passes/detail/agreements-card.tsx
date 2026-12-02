import { useQuery } from '@tanstack/react-query';
import { FileSignature } from 'lucide-react';
import type { PassDetailDto } from '@/shared/contracts/passes.ts';
import { AgreementAcceptanceListSchema } from '@/shared/contracts/scan-agreements.ts';
import { api } from '@/web/lib/api.ts';
import { isApiError } from '@/web/lib/errors.ts';
import { formatDateTimeIn } from '@/web/lib/format.ts';
import { useMode } from '@/web/lib/mode.ts';
import {
  Badge,
  Card,
  CardBody,
  CardHeader,
  ListRow,
  ListRows,
  SkeletonRows,
} from '@/web/ui/index.ts';
import { QueryFailed } from '@/web/ui/query-failed.tsx';
import { useOrgTimeZone } from '../../settings/use-org-time-zone.ts';
import { usePassForeign } from '../pass-foreign.ts';

/** What this pass has signed. Hidden until it has signed something, for a pass of the other mode and where the plan has no walk-ins. */
export function AgreementsCard({ pass }: { pass: PassDetailDto }) {
  const mode = useMode();
  const foreign = usePassForeign(pass);
  const zone = useOrgTimeZone(pass.orgId);
  const query = useQuery({
    queryKey: ['passes', 'detail', pass.id, 'agreements', mode],
    queryFn: ({ signal }) =>
      api.get(
        `/api/v1/passes/${encodeURIComponent(pass.id)}/agreements`,
        AgreementAcceptanceListSchema,
        { signal },
      ),
    enabled: !foreign,
  });
  if (foreign) return null;
  if (query.isPending)
    return (
      <Card>
        <CardHeader title="Agreements" />
        <CardBody>
          <SkeletonRows rows={1} label="Loading agreements" />
        </CardBody>
      </Card>
    );
  if (query.isError)
    return isApiError(query.error) && query.error.isForbidden ? null : (
      <Card>
        <CardHeader title="Agreements" />
        <CardBody>
          <QueryFailed
            compact
            subject="agreements"
            error={query.error}
            onRetry={() => query.refetch()}
          />
        </CardBody>
      </Card>
    );
  const rows = query.data.items;
  if (rows.length === 0) return null;
  return (
    <Card>
      <CardHeader title="Agreements" />
      <CardBody>
        <ListRows label="Agreements">
          {rows.map((row) => (
            <ListRow
              key={row.id}
              leading={<FileSignature aria-hidden />}
              title={`${row.title} v${row.version}`}
              pills={row.current ? undefined : <Badge tone="warning">Out of date</Badge>}
              meta={`${formatDateTimeIn(row.acceptedAt, zone)} · ${row.typedName}${
                row.minorName ? ` for ${row.minorName}` : ''
              }`}
            />
          ))}
        </ListRows>
      </CardBody>
    </Card>
  );
}
