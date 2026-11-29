import type { ReactNode } from 'react';
import { STATE_COPY } from '@/shared/copy/states.ts';
import { DEFAULT_TIME_ZONE } from '@/shared/time-zone.ts';
import { requestIdOf } from '@/web/lib/errors.ts';
import { zoneLabel } from '@/web/lib/timezones.ts';
import { Card, CardBody, CardHeader, KeyValue, SkeletonRows, StateView } from '@/web/ui/index.ts';
import { useOrgPlan } from '../plan/queries.ts';
import { ORG_FIELDS } from './fields-org.ts';
import { useSettings } from './queries.ts';
import { SettingsForm } from './settings-form.tsx';

/** The card is the section: rows render without their own heading. */
const inGroup = (group: string) =>
  ORG_FIELDS.filter((f) => f.group === group).map(({ group: _group, ...field }) => field);
const GENERAL = inGroup('General');
const EMAIL_LIMITS = inGroup('Email limits');
const PRIVACY = inGroup('Privacy');
const BODIES_KEY = 'requestLog.bodies';

function FormCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card>
      <CardHeader title={title} />
      <CardBody className="flex flex-col gap-4">{children}</CardBody>
    </Card>
  );
}

/** What a member without org:manage sees: the effective values. */
function ReadOnlySettings({ orgId }: { orgId: string }) {
  const query = useSettings(`org:${orgId}`);
  const zoneEntry = query.data?.items.find((item) => item.key === 'org.timeZone');
  const zoneValue = () => {
    const zone = typeof zoneEntry?.value === 'string' ? zoneEntry.value : DEFAULT_TIME_ZONE;
    const name = zoneLabel(zone);
    return zoneEntry?.source === 'org' ? name : `${name} · default`;
  };
  return (
    <Card>
      <CardHeader title="General" />
      <CardBody>
        {query.isPending ? (
          <SkeletonRows rows={3} label="Loading settings" />
        ) : query.isError ? (
          <StateView
            size="inline"
            state="failed"
            alert
            title={STATE_COPY.errorTitle}
            line="Settings did not load."
            reference={requestIdOf(query.error)}
            onRetry={() => query.refetch()}
          />
        ) : (
          <KeyValue items={[{ label: 'Time zone', value: zoneValue() }]} />
        )}
      </CardBody>
    </Card>
  );
}

/** The organization's own settings; an empty input follows the platform default. */
export function OrgSettingsSections({
  orgId,
  canManage,
  sandbox = false,
}: {
  orgId: string;
  canManage: boolean;
  /** A sandbox always records bodies, so the switch is not offered. */
  sandbox?: boolean;
}) {
  const plan = useOrgPlan(orgId, canManage && !sandbox);
  if (!canManage) return <ReadOnlySettings orgId={orgId} />;
  const scope = `org:${orgId}`;
  const api = plan.data?.features.find((f) => f.key === 'api') !== undefined;
  const privacy = sandbox || !api ? PRIVACY.filter((f) => f.key !== BODIES_KEY) : PRIVACY;
  return (
    <>
      <FormCard title="General">
        <SettingsForm scope={scope} fields={GENERAL} />
      </FormCard>
      <FormCard title="Email limits">
        <SettingsForm scope={scope} fields={EMAIL_LIMITS} />
      </FormCard>
      <FormCard title="Privacy">
        <SettingsForm scope={scope} fields={privacy} />
      </FormCard>
    </>
  );
}
