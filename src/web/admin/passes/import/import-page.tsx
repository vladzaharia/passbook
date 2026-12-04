import { IMPORT_COPY as C } from '@/shared/copy/imports.ts';
import { STATE_COPY } from '@/shared/copy/states.ts';
import { OrgChooser } from '@/web/ui/layout/org-chooser.tsx';
import { useOrgScope } from '../../../lib/org-filter.tsx';
import { PageHeader, StateView } from '../../../ui/index.ts';
import { RecentImports } from './recent.tsx';
import { SourceStep } from './source-step.tsx';

/** Start an import and see the recent ones. */
export function ImportPage() {
  const { orgId, membership } = useOrgScope();
  const canOperate = membership?.capabilities.includes('passes:operate') ?? false;
  if (!orgId) return <OrgChooser title={C.chooseOrg} />;
  // The source step wears the wizard frame, whose h1 is the page title; only the refusal needs a header.
  if (!canOperate)
    return (
      <>
        <PageHeader title={C.title} />
        <StateView state="no-access" art="lock" title={STATE_COPY.forbidden} />
      </>
    );
  return (
    <SourceStep orgId={orgId}>
      <RecentImports orgId={orgId} />
    </SourceStep>
  );
}
