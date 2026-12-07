import type { ReactNode } from 'react';
import { BRAND as BADGEIN } from '@/generated/brand-marks/badgein.ts';
import { ASSURANCE_LEVELS, OVERRIDE_BUDGET } from '@/shared/contracts/assurance.ts';
import { SCAN_BADGE_COPY } from '@/shared/copy/scan-badges.ts';
import { useOrgScope } from '@/web/lib/org-filter.tsx';
import { BrandMark } from '@/web/ui/brand-mark.tsx';
import {
  Callout,
  Card,
  CardHeader,
  NumberStepper,
  QueryFailed,
  SaveBar,
  SegmentedControl,
  SkeletonRows,
  SwitchRow,
} from '@/web/ui/index.ts';
import { LevelRow } from './level-row.tsx';
import { QuadResetSection } from './quad-reset-section.tsx';
import { SCAN_SETTINGS_COPY as C } from './scan-settings-copy.ts';
import { useBadgeSettings } from './use-badge-settings.ts';

const ACCESS_LEVELS = ['low', 'medium'] as const;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card>
      <CardHeader title={title} />
      <div className="divide-y divide-border">{children}</div>
    </Card>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3.5">
      <span className="font-semibold text-fg-strong text-sm">{label}</span>
      {children}
    </div>
  );
}

/** Scanning settings: badge sign-in, the minimum levels and in-person overrides. */
export function ScanSettingsTab({ orgId }: { orgId: string }) {
  const { membership } = useOrgScope();
  const canEdit = membership?.capabilities.includes('org:manage') === true;
  const s = useBadgeSettings(orgId);
  if (s.settings.isPending) return <SkeletonRows label="Loading settings" />;
  if (!s.draft || !s.stored)
    return (
      <QueryFailed
        subject={C.subject}
        error={s.settings.error}
        onRetry={() => s.settings.refetch()}
      />
    );
  const { draft, stored } = s;
  const enabled = draft['scan.badges.enabled'];
  const off = !canEdit;
  const badgesOff = stored['scan.badges.enabled'] && !enabled;
  const factorWeaker =
    stored['scan.overrideFactor'] === 'dynamic' && draft['scan.overrideFactor'] === 'any';
  const budgetHigher = draft['scan.overrideBudgetPerHour'] > stored['scan.overrideBudgetPerHour'];
  return (
    <div className="grid max-w-3xl gap-4">
      <Section title={C.badges}>
        <div className="grid gap-3 px-4 py-3.5">
          <SwitchRow
            label={
              <span className="inline-flex items-center gap-1.5">
                <BrandMark brand={BADGEIN} size={20} />
                {C.badgeSignIn}
              </span>
            }
            checked={enabled}
            disabled={off}
            onCheckedChange={(on) => s.edit('scan.badges.enabled', on)}
          />
          {enabled ? <Callout tone="info">{SCAN_BADGE_COPY.badgesOn}</Callout> : null}
          {badgesOff ? <Callout tone="warning">{C.badgesOffWarning}</Callout> : null}
        </div>
      </Section>
      <Section title={C.levels}>
        <LevelRow
          label={C.signIn}
          levels={ASSURANCE_LEVELS}
          value={draft['scan.levels.signIn']}
          stored={stored['scan.levels.signIn']}
          badgesEnabled={enabled}
          staffPin
          disabled={off}
          error={s.refusedFields['scan.levels.signIn']}
          onChange={(v) => s.edit('scan.levels.signIn', v)}
        />
        <LevelRow
          label={C.approve}
          levels={ASSURANCE_LEVELS}
          value={draft['scan.levels.approve']}
          stored={stored['scan.levels.approve']}
          badgesEnabled={enabled}
          staffPin
          disabled={off}
          error={s.refusedFields['scan.levels.approve']}
          onChange={(v) => s.edit('scan.levels.approve', v)}
        />
        <LevelRow
          label={C.access}
          levels={ACCESS_LEVELS}
          value={draft['scan.levels.access']}
          stored={stored['scan.levels.access']}
          badgesEnabled={enabled}
          staffPin={false}
          disabled={off}
          onChange={(v) => s.edit('scan.levels.access', v)}
        />
      </Section>
      <Section title={C.overrides}>
        <Row label={C.managerBadge}>
          <SegmentedControl
            label={C.managerBadge}
            options={[
              { value: 'any', label: C.anyBadge, disabled: off },
              { value: 'dynamic', label: C.rollingOrTag, disabled: off },
            ]}
            value={draft['scan.overrideFactor']}
            onValueChange={(v) => s.edit('scan.overrideFactor', v)}
            {...(factorWeaker
              ? { tone: 'warn' as const, marked: stored['scan.overrideFactor'] }
              : {})}
          />
        </Row>
        <Row label={C.limit}>
          <NumberStepper
            label={C.limit}
            value={draft['scan.overrideBudgetPerHour']}
            min={OVERRIDE_BUDGET.min}
            max={OVERRIDE_BUDGET.max}
            unit={C.perManagerHour}
            disabled={off}
            onValueChange={(v) => s.edit('scan.overrideBudgetPerHour', v)}
          />
        </Row>
        {factorWeaker || budgetHigher ? (
          <div className="px-4 py-3.5">
            <Callout tone="warning">{C.weaker}</Callout>
          </div>
        ) : null}
      </Section>
      <QuadResetSection orgId={orgId} canEdit={canEdit} />
      {canEdit ? (
        <SaveBar
          dirty={s.changed.length > 0}
          saving={s.saving}
          label={C.changes(s.changed.length)}
          saveLabel={s.stepUp ? SCAN_BADGE_COPY.stepUp : C.save}
          onSave={s.submit}
          onDiscard={s.discard}
        />
      ) : null}
    </div>
  );
}
