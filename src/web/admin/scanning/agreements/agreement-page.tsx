import { useState } from 'react';
import { ENTITLEMENT_LABEL } from '@/shared/copy/entitlements/labels.ts';
import { PRESET_LABEL } from '@/shared/copy/entitlements/text.ts';
import { useOrgTimeZone } from '@/web/admin/settings/use-org-time-zone.ts';
import { useOrgScope } from '@/web/lib/org-filter.tsx';
import { IncludedFromView } from '@/web/ui/included-from.tsx';
import { detailError, PageHeader, SkeletonDetail } from '@/web/ui/index.ts';
import { gatedFeature } from '@/web/ui/query-failure.ts';
import { useEntitled } from '../plan-gate.ts';
import { AgreementDetail } from './agreement-detail.tsx';
import { useAgreement, useVersions } from './api.ts';

const KEY = 'scanning.kioskWalkIn';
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
  if (failed && gatedFeature(failed.error) === KEY) return gate(orgId, membership?.capabilities);
  if (!entitled) return gate(orgId, membership?.capabilities);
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

function gate(orgId: string | undefined, caps: readonly string[] | undefined) {
  return (
    <IncludedFromView
      plan={{ id: 'business', name: PRESET_LABEL.business }}
      line={`${ENTITLEMENT_LABEL[KEY]}.`}
      canManage={Boolean(caps?.includes('org:manage'))}
      planHref={orgId ? `/admin/o/${orgId}/plan` : '/admin'}
    />
  );
}
