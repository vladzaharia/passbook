import { useQuery } from '@tanstack/react-query';
import { type RefObject, useEffect, useState } from 'react';
import type { StaffAccess } from '../../../shared/contracts/scan-staff-access.ts';
import { TRY_AGAIN_COPY } from '../../../shared/copy/scan-ended.ts';
import { isApiError } from '../../lib/errors.ts';
import { Button, buttonVariants } from '../../ui/button.tsx';
import { Callout } from '../../ui/callout.tsx';
import { FormField } from '../../ui/field.tsx';
import { ModeLabel } from '../../ui/layout/mode-label.tsx';
import { Select } from '../../ui/select.tsx';
import { UI_COPY } from '../ui/copy.ts';
import { StageChecking } from '../ui/stage.tsx';
import { StageCard } from '../ui/stage-card.tsx';
import { POLARIS_SIGN_IN_HREF } from './pair-qr.ts';
import { needsPolarisSignIn, staffAccessQuery, staffJoinMessage, staffOrgs } from './staff-join.ts';

type Org = StaffAccess['orgs'][number];

/** The staff person's events: pick the organization and event. Zero events is an empty state. */
export function StaffScopeSheet({
  orgs,
  busy,
  error,
  signIn = false,
  linked = false,
  onJoin,
  onCancel,
}: {
  orgs: readonly Org[];
  busy: boolean;
  error?: string | null;
  /** The refusal is fixed by a Polaris ID sign-in: offer it. */
  signIn?: boolean;
  /** The account is linked, so an empty list means no open event rather than no access. */
  linked?: boolean;
  onJoin: (sessionId: string) => void;
  onCancel: () => void;
}) {
  const [orgId, setOrgId] = useState(orgs.length === 1 ? (orgs[0]?.orgId ?? '') : '');
  const org = orgs.find((o) => o.orgId === orgId);
  const [picked, setPicked] = useState('');
  const sessions = org?.sessions ?? [];
  const sessionId = sessions.some((s) => s.id === picked)
    ? picked
    : sessions.length === 1
      ? (sessions[0]?.id ?? '')
      : '';
  const copy = UI_COPY.staffScope;
  if (orgs.length === 0)
    return (
      <StageCard state="staff-scope" title={copy.title} testId="scan-staff-scope">
        <Callout>{linked ? copy.noEvents : copy.empty}</Callout>
        <Button variant="ghost" size="lg" className="w-full" onClick={onCancel}>
          {copy.usePairing}
        </Button>
      </StageCard>
    );
  return (
    <StageCard
      state="staff-scope"
      title={copy.title}
      testId="scan-staff-scope"
      lineError={error ?? undefined}
    >
      <div className="flex flex-col gap-4">
        {orgs.length > 1 ? (
          <FormField label={UI_COPY.organization}>
            {(p) => (
              <Select
                {...p}
                value={orgId}
                disabled={busy}
                placeholder={copy.chooseOrganization}
                onValueChange={(id) => {
                  setOrgId(id);
                  setPicked('');
                }}
                options={orgs.map((o) => ({ value: o.orgId, label: o.orgName }))}
              />
            )}
          </FormField>
        ) : null}
        <FormField label={UI_COPY.event}>
          {(p) => (
            <Select
              {...p}
              value={sessionId}
              disabled={busy || !org}
              placeholder={copy.chooseEvent}
              onValueChange={setPicked}
              options={sessions.map((s) => ({
                value: s.id,
                label: s.name,
                icon: <ModeLabel mode={s.mode} />,
              }))}
            />
          )}
        </FormField>
      </div>
      <Button
        size="lg"
        className="w-full"
        loading={busy}
        disabled={!sessionId}
        onClick={() => onJoin(sessionId)}
      >
        {copy.join}
      </Button>
      {signIn ? (
        <a
          className={`${buttonVariants({ variant: 'secondary', size: 'lg' })} w-full`}
          href={POLARIS_SIGN_IN_HREF}
        >
          {UI_COPY.polarisSignIn}
        </a>
      ) : null}
      <Button variant="ghost" size="lg" className="w-full" disabled={busy} onClick={onCancel}>
        {copy.usePairing}
      </Button>
    </StageCard>
  );
}

/**
 * Loads the person's staff access and starts scanning: one organization with one event starts at
 * once (`autoStart`), several show the sheet. `onUnavailable` runs when the account is not a
 * Polaris ID sign-in, so the pairing screen shows instead.
 */
export function StaffStart({
  userId,
  join,
  onCancel,
  onUnavailable,
  autoStart = true,
  autoStarted,
}: {
  userId: string;
  join: (sessionId: string) => Promise<void>;
  onCancel: () => void;
  onUnavailable: () => void;
  /** A manager chose this sheet: nothing starts without a pick. */
  autoStart?: boolean;
  /** Held by the page: a scanner that signed out must not rejoin by itself. */
  autoStarted: RefObject<boolean>;
}) {
  const access = useQuery(staffAccessQuery(userId));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [signIn, setSignIn] = useState(false);
  const start = (sessionId: string) => {
    setBusy(true);
    setError('');
    setSignIn(false);
    join(sessionId)
      .catch((e) => {
        setError(staffJoinMessage(e));
        setSignIn(needsPolarisSignIn(e));
      })
      .finally(() => setBusy(false));
  };
  const orgs = access.data ? staffOrgs(access.data) : null;
  const only =
    access.data?.orgs.length === 1 && orgs?.length === 1 && orgs[0]?.sessions.length === 1
      ? orgs[0].sessions[0]
      : null;
  const refused = isApiError(access.error) && [401, 403].includes(access.error.status);
  useEffect(() => {
    if (refused) onUnavailable();
  }, [refused, onUnavailable]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: start is stable enough; the ref guards a second run
  useEffect(() => {
    if (autoStart && only && !autoStarted.current) {
      autoStarted.current = true;
      start(only.id);
    }
  }, [autoStart, only]);
  if (access.isError && !refused)
    return (
      <StageCard state="staff-scope" title={UI_COPY.staffScope.title} testId="scan-staff-scope">
        <Callout tone="danger">{staffJoinMessage(access.error)}</Callout>
        <Button size="lg" className="w-full" onClick={() => void access.refetch()}>
          {TRY_AGAIN_COPY}
        </Button>
        <Button variant="ghost" size="lg" className="w-full" onClick={onCancel}>
          {UI_COPY.staffScope.usePairing}
        </Button>
      </StageCard>
    );
  if (!orgs || refused) return <StageChecking />;
  // The one event is joining: the sheet stays (disabled) so a refusal shows its line and a way out.
  return (
    <StaffScopeSheet
      orgs={orgs}
      busy={busy}
      error={error}
      signIn={signIn}
      linked={(access.data?.orgs.length ?? 0) > 0}
      onJoin={start}
      onCancel={onCancel}
    />
  );
}
