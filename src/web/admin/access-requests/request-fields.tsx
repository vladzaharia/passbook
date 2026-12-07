import type { AccessRequestDetail } from '@/shared/contracts/access-requests.ts';
import { SIZE_LABELS } from '@/shared/copy/access.ts';
import { PRESET_LABEL } from '@/shared/copy/entitlements/text.ts';
import { formatDateTime } from '@/web/lib/format.ts';
import { KeyValue } from '@/web/ui/index.ts';

const safeUrl = (value: string | null | undefined) => {
  try {
    const { protocol } = new URL(value ?? '');
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
};

/** Plan as the person picked it: the catalog's name (the built-in name until it loads), or "Not sure". */
export const planLabel = (plan: string, names: ReadonlyMap<string, string> | undefined) =>
  plan === 'unsure'
    ? 'Not sure'
    : (names?.get(plan) ?? PRESET_LABEL[plan as keyof typeof PRESET_LABEL] ?? plan);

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
        { label: 'Role', value: r.role },
        { label: 'Organization', value: r.orgName },
        {
          label: 'Website',
          value: safeUrl(r.orgUrl) ? (
            <a
              href={r.orgUrl ?? undefined}
              target="_blank"
              rel="noopener noreferrer"
              className="cursor-pointer text-accent-fg underline-offset-2 hover:underline"
            >
              {r.orgUrl}
            </a>
          ) : (
            r.orgUrl || null
          ),
        },
        { label: 'Size', value: SIZE_LABELS[r.size] },
        { label: 'Plan', value: planLabel(r.plan, planNames) },
        { label: 'Purpose', value: r.purpose || null },
        { label: 'Time zone', value: r.timeZone },
        { label: 'First submitted', value: formatDateTime(r.createdAt) },
        { label: 'Last submitted', value: formatDateTime(r.lastSubmittedAt) },
        ...(r.submitCount > 1 ? [{ label: 'Times submitted', value: String(r.submitCount) }] : []),
        {
          label: 'Message',
          value: r.message ? <span className="whitespace-pre-wrap">{r.message}</span> : null,
        },
      ]}
    />
  );
}
