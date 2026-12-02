import { useQuery } from '@tanstack/react-query';
import { FileSignature } from 'lucide-react';
import type { PassDetailDto } from '@/shared/contracts/passes.ts';
import { AgreementAcceptanceListSchema } from '@/shared/contracts/scan-agreements.ts';
import { api } from '@/web/lib/api.ts';
import { ApiError } from '@/web/lib/errors.ts';
import { formatDateTimeIn } from '@/web/lib/format.ts';
import { useMode } from '@/web/lib/mode.ts';
import { Card, CardBody, CardHeader, ErrorState, ListRow, ListRows } from '@/web/ui/index.ts';
import { useOrgTimeZone } from '../../settings/use-org-time-zone.ts';

/** What this pass has signed. Hidden until it has signed something, and where the plan has no walk-ins. */
export function AgreementsCard({ pass }: { pass: PassDetailDto }) {
  const mode = useMode();
  const zone = useOrgTimeZone(pass.orgId);
  const query = useQuery({
    queryKey: ['passes', 'detail', pass.id, 'agreements', mode],
    queryFn: ({ signal }) =>
      api.get(
        `/api/v1/passes/${encodeURIComponent(pass.id)}/agreements`,
        AgreementAcceptanceListSchema,
        {
          signal,
        },
      ),
  });
  if (query.isError)
    return query.error instanceof ApiError && query.error.status === 403 ? null : (
      <Card>
        <CardHeader title="Agreements" />
        <CardBody>
          <ErrorState inline error={query.error} onRetry={() => void query.refetch()} />
        </CardBody>
      </Card>
    );
  const rows = query.data?.items ?? [];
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
