import { useQuery } from '@tanstack/react-query';
import { type RefObject, useEffect, useState } from 'react';
import type { StaffAccess } from '../../../shared/contracts/scan-staff-access.ts';
import { isApiError } from '../../lib/errors.ts';
import { Button } from '../../ui/button.tsx';
import { Callout } from '../../ui/callout.tsx';
import { FormField } from '../../ui/field.tsx';
import { Select } from '../../ui/select.tsx';
import { UI_COPY } from '../ui/copy.ts';
import { StageCard } from '../ui/stage-card.tsx';
import { sessionLabel, staffAccessQuery, staffJoinMessage, staffOrgs } from './staff-join.ts';

type Org = StaffAccess['orgs'][number];

/** The staff person's events: pick the organization and event. Zero events is an empty state. */
export function StaffScopeSheet({
  orgs,
  busy,
  error,
  onJoin,
  onCancel,
}: {
  orgs: readonly Org[];
  busy: boolean;
  error?: string | null;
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
        <Callout>{copy.empty}</Callout>
        <Button variant="secondary" size="lg" className="w-full" onClick={onCancel}>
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
                placeholder={UI_COPY.organization}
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
              options={sessions.map((s) => ({ value: s.id, label: sessionLabel(s) }))}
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
      <Button variant="ghost" size="lg" className="w-full" disabled={busy} onClick={onCancel}>
        {copy.usePairing}
      </Button>
    </StageCard>
  );
}

/**
 * Loads the person's staff access and starts scanning: one organization with one event starts at
 * once, several show the sheet. `onUnavailable` runs when the account is not a Polaris ID sign-in,
 * so the pairing screen shows instead.
 */
export function StaffStart({
  userId,
  join,
  onCancel,
  onUnavailable,
  skipEmpty = false,
  autoStarted,
}: {
  userId: string;
  join: (sessionId: string) => Promise<void>;
  onCancel: () => void;
  onUnavailable: () => void;
  /** Admins with no staff link go straight to the pairing screen, not an empty state. */
  skipEmpty?: boolean;
  /** Held by the page: a scanner that signed out must not rejoin by itself. */
  autoStarted: RefObject<boolean>;
}) {
  const access = useQuery(staffAccessQuery(userId));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const start = (sessionId: string) => {
    setBusy(true);
    setError('');
    join(sessionId)
      .catch((e) => setError(staffJoinMessage(e)))
      .finally(() => setBusy(false));
  };
  const orgs = access.data ? staffOrgs(access.data) : null;
  const only = orgs?.length === 1 && orgs[0]?.sessions.length === 1 ? orgs[0].sessions[0] : null;
  const refused = isApiError(access.error) && [401, 403].includes(access.error.status);
  useEffect(() => {
    if (refused || (skipEmpty && orgs?.length === 0)) onUnavailable();
  }, [refused, skipEmpty, orgs, onUnavailable]);
  useEffect(() => {
    if (only && !autoStarted.current) {
      autoStarted.current = true;
      start(only.id);
    }
  });
  if (access.isError && !refused)
    return (
      <StageCard state="staff-scope" title={UI_COPY.staffScope.title} testId="scan-staff-scope">
        <Callout tone="danger">{staffJoinMessage(access.error)}</Callout>
        <Button size="lg" className="w-full" onClick={() => void access.refetch()}>
          Try again
        </Button>
        <Button variant="ghost" size="lg" className="w-full" onClick={onCancel}>
          {UI_COPY.staffScope.usePairing}
        </Button>
      </StageCard>
    );
  if (!orgs || refused || (skipEmpty && orgs.length === 0))
    return (
      <StageCard state="staff-scope" title={UI_COPY.staffScope.title} testId="scan-staff-scope">
        <Callout>{UI_COPY.staffScope.loading}</Callout>
      </StageCard>
    );
  // The one event is joining: the sheet stays (disabled) so a refusal shows its line and a way out.
  return (
    <StaffScopeSheet orgs={orgs} busy={busy} error={error} onJoin={start} onCancel={onCancel} />
  );
}
