import { Download } from 'lucide-react';
import { DATA_REQUEST_COPY } from '@/shared/copy/privacy.ts';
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
      DATA_REQUEST_COPY.receipt.downloadFailed,
    ).catch((cause: unknown) => toast.error(cause, DATA_REQUEST_COPY.receipt.downloadTitle));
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
              { label: DATA_REQUEST_COPY.receipt.written, value: formatDateTime(r.ranAt) },
              { label: DATA_REQUEST_COPY.receipt.deleted, value: formatCount(r.deleted) },
              { label: DATA_REQUEST_COPY.receipt.anonymised, value: formatCount(r.anonymised) },
              {
                label: DATA_REQUEST_COPY.receipt.chain,
                value: (
                  <Badge tone={r.verified ? 'success' : 'danger'}>
                    {r.verified
                      ? DATA_REQUEST_COPY.receipt.verified
                      : DATA_REQUEST_COPY.receipt.notVerified}
                  </Badge>
                ),
              },
              { label: DATA_REQUEST_COPY.receipt.number, value: String(r.seq), mono: true },
              { label: DATA_REQUEST_COPY.receipt.digest, value: short(r.refsDigest), mono: true },
              { label: DATA_REQUEST_COPY.receipt.mac, value: short(r.mac), mono: true },
            ]}
          />
        ) : null}
      </CardBody>
    </Card>
  );
}
