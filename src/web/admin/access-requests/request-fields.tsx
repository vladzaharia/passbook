import type { AccessRequestDetail } from '@/shared/contracts/access-requests.ts';
import { SIZE_LABELS } from '@/shared/copy/access.ts';
import { ACCESS_REQUESTS_COPY as COPY } from '@/shared/copy/access-requests.ts';
import { formatDateTime } from '@/web/lib/format.ts';
import { KeyValue } from '@/web/ui/index.ts';

/** Plan as the person picked it: the catalog's name, or "Not sure". */
export const planLabel = (plan: string, names: ReadonlyMap<string, string> | undefined) =>
  plan === 'unsure' ? 'Not sure' : (names?.get(plan) ?? plan);

export function RequestFields({
  request: r,
  planNames,
}: {
  request: AccessRequestDetail;
  planNames: ReadonlyMap<string, string> | undefined;
}) {
  return (
    <KeyValue
      items={[
        { label: 'Email', value: r.email },
        { label: 'Role', value: r.role },
        { label: 'Organization', value: r.orgName },
        {
          label: 'Website',
          value: r.orgUrl ? (
            <a
              href={r.orgUrl}
              target="_blank"
              rel="noreferrer noopener"
              className="cursor-pointer text-accent-fg underline-offset-2 hover:underline"
            >
              {r.orgUrl}
            </a>
          ) : null,
        },
        { label: 'Size', value: SIZE_LABELS[r.size] },
        { label: 'Plan', value: planLabel(r.plan, planNames) },
        { label: 'Purpose', value: r.purpose || null },
        { label: 'Time zone', value: r.timeZone },
        { label: 'First submitted', value: formatDateTime(r.createdAt) },
        { label: 'Last submitted', value: formatDateTime(r.lastSubmittedAt) },
        {
          label: 'Times submitted',
          value: r.submitCount > 1 ? COPY.sentTimes(r.submitCount) : '1',
        },
        {
          label: 'Message',
          value: r.message ? <span className="whitespace-pre-wrap">{r.message}</span> : null,
        },
      ]}
    />
  );
}
