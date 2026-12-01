import { useState } from 'react';
import { useOrgTimeZone } from '@/web/admin/settings/use-org-time-zone.ts';
import { useOrgScope } from '@/web/lib/org-filter.tsx';
import { detailError, PageHeader, SkeletonDetail } from '@/web/ui/index.ts';
import { gatedFeature } from '@/web/ui/query-failure.ts';
import { useEntitled } from '../plan-gate.ts';
import { AgreementDetail } from './agreement-detail.tsx';
import { AgreementsIncluded, AGREEMENT_KEY as KEY } from './agreement-gate.tsx';
import { useAgreement, useVersions } from './api.ts';

const BACK = { to: '/admin/scanning', search: { tab: 'agreements' } } as const;

export function AgreementPage({ agreementId }: { agreementId: string }) {
  const { orgId, membership } = useOrgScope();
  const zone = useOrgTimeZone(orgId);
  const entitled = useEntitled(orgId, KEY);
  const agreement = useAgreement(agreementId);
  const versions = useVersions(agreementId);
  const [picked, setPicked] = useState<number>();
  const header = (
    <PageHeader
      title="Agreement"
      breadcrumbs={[
        { label: 'Scanning', to: '/admin/scanning' },
        { label: 'Agreements', ...BACK },
        { label: 'Agreement' },
      ]}
    />
  );
  const failed = agreement.isError ? agreement : versions.isError ? versions : undefined;
  if (failed && gatedFeature(failed.error) === KEY)
    return <AgreementsIncluded orgId={orgId} caps={membership?.capabilities} />;
  if (!entitled) return <AgreementsIncluded orgId={orgId} caps={membership?.capabilities} />;
  if (failed) {
    return detailError(failed, {
      entity: 'agreement',
      to: '/admin/scanning',
      back: 'agreements',
      header,
    });
  }
  if (!agreement.data || !versions.data) {
    return (
      <>
        {header}
        <SkeletonDetail label="Loading agreement" />
      </>
    );
  }
  const list = versions.data;
  const shown =
    list.find((v) => v.version === picked) ?? list.find((v) => v.publishedAt === null) ?? list[0];
  return (
    <AgreementDetail
      key={`${agreement.data.id}:${shown?.id ?? 'new'}:${shown?.publishedAt ?? 0}`}
      agreement={agreement.data}
      versions={list}
      version={shown}
      canManage={Boolean(membership?.capabilities.includes('scanning:manage'))}
      zone={zone}
      onPick={setPicked}
    />
  );
}
