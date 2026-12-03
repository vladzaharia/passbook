import { Download } from 'lucide-react';
import { DATA_REQUEST_COPY } from '@/shared/copy/data-requests.ts';
import { formatCount, formatDateTime } from '@/web/lib/format.ts';
import { modeHeaders } from '@/web/lib/mode.ts';
import { saveFromApi } from '@/web/lib/save-file.ts';
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  KeyValue,
  SkeletonRows,
  toast,
} from '@/web/ui/index.ts';
import { QueryFailed } from '@/web/ui/query-failed.tsx';
import { receiptPath, useRequestReceipt } from './queries.ts';

const short = (v: string | null) => (v ? `${v.slice(0, 12)}…` : null);

/** The signed record of a finished erasure: counts and digests, never what was deleted. */
export function ReceiptCard({ orgId, id }: { orgId: string; id: string }) {
  const query = useRequestReceipt(orgId, id, true);
  const save = () =>
    saveFromApi(
      receiptPath(id, orgId),
      `data-request-receipt-${id}.json`,
      modeHeaders(),
      'Could not download the receipt.',
    ).catch((cause: unknown) => toast.error(cause, 'Could not download'));
  const r = query.data?.receipt;
  return (
    <Card>
      <CardHeader
        title={DATA_REQUEST_COPY.receiptTitle}
        actions={
          r ? (
            <Button
              variant="ghost"
              size="sm"
              iconStart={<Download aria-hidden />}
              onClick={() => void save()}
            >
              {DATA_REQUEST_COPY.download}
            </Button>
          ) : undefined
        }
      />
      <CardBody>
        {query.isPending ? (
          <SkeletonRows rows={3} label="Loading receipt" />
        ) : query.isError ? (
          <QueryFailed
            error={query.error}
            subject="Receipt"
            onRetry={() => query.refetch()}
            compact
          />
        ) : r ? (
          <KeyValue
            items={[
              { label: 'Written', value: formatDateTime(r.ranAt) },
              { label: 'Deleted', value: formatCount(r.deleted) },
              { label: 'Anonymised', value: formatCount(r.anonymised) },
              {
                label: 'Chain',
                value: (
                  <Badge tone={r.verified ? 'success' : 'danger'}>
                    {r.verified ? 'Verified' : 'Not verified'}
                  </Badge>
                ),
              },
              { label: 'Number', value: String(r.seq), mono: true },
              { label: 'Passes digest', value: short(r.refsDigest), mono: true },
              { label: 'MAC', value: short(r.mac), mono: true },
            ]}
          />
        ) : null}
      </CardBody>
    </Card>
  );
}
