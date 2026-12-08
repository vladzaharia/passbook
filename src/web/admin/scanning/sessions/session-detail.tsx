import { Plus } from 'lucide-react';
import { useRef, useState } from 'react';
import type { z } from 'zod';
import type { ScanRole } from '@/shared/contracts/scan.ts';
import type {
  ScanningDevice,
  ScanningSession,
  ScanningSessionDetailSchema,
} from '@/shared/contracts/scanning-sessions.ts';
import { isKioskRole } from '@/shared/scan-roles.ts';
import { BELOW_XL, useMediaQuery } from '@/web/lib/media.ts';
import { Badge, Button, CheckboxField, EmptyState, PageHeader, TwoPane } from '@/web/ui/index.ts';
import { CreatedCallout, useCreated } from '../../../ui/created-callout.tsx';
import { useOrgTimeZone } from '../../settings/use-org-time-zone.ts';
import { CustomerSheetButton } from '../customer/customer-sheet-button.tsx';
import { KioskDeviceCard } from '../kiosk/kiosk-device-card.tsx';
import { AddDeviceDialog } from './add-device-dialog.tsx';
import { useUpdateSession } from './api.ts';
import { DeviceCard } from './device-card.tsx';
import { useDeviceMove } from './device-replace.tsx';
import { SelectableDevice, SelectionBar, useDeviceSelection } from './device-selection.tsx';
import { DeviceSheet } from './device-sheet.tsx';
import { DeviceTypeDialog } from './device-type-dialog.tsx';
import { EndSessionDialog } from './end-session-dialog.tsx';
import { HelpLog } from './help-log.tsx';
import { PairSheet } from './pair-sheet.tsx';
import { PrintKitWizard } from './print-kit-wizard.tsx';
import { SessionActions } from './session-actions.tsx';
import { SessionActivity } from './session-activity.tsx';
import { SessionChecks } from './session-checks.tsx';
import { SessionPairDialog, SessionRevokeDialog } from './session-device-dialogs.tsx';
import { SessionRulesDialog } from './session-dialog.tsx';
import { useSessionFixes } from './session-fixes.ts';
import { HoursBanner, type HoursDialog, HoursDialogs } from './session-hours-actions.tsx';
import { useSessionLive } from './session-live.ts';
import { useDropSearchFlags } from './session-search-flags.ts';
import { SessionSetup } from './session-setup.tsx';
import { SessionStatePill } from './session-state.tsx';
import { SessionSummary } from './session-summary.tsx';
import { SessionTonight } from './session-tonight.tsx';
import { requirePracticeOf, TrainingSection } from './training-section.tsx';

export function SessionDetail({
  session: s,
  deviceId,
  addDevice,
  pair = false,
  canManage,
  onDuplicate,
}: {
  session: z.infer<typeof ScanningSessionDetailSchema>;
  deviceId: string | undefined;
  addDevice: boolean;
  pair?: boolean;
  canManage: boolean;
  onDuplicate: (session: ScanningSession) => void;
}) {
  const update = useUpdateSession(s.id);
  const setupNote = useCreated<string>(`scan-setup:${s.id}`);
  const [dialog, setDialog] = useState<
    'rules' | 'add' | 'pair' | 'end' | 'type' | 'kit' | HoursDialog | undefined
  >(canManage && pair ? 'pair' : canManage && addDevice ? 'add' : undefined);
  useDropSearchFlags(addDevice, pair, dialog);
  const [selected, setSelected] = useState<string | undefined>(deviceId);
  const [pairing, setPairing] = useState<string>();
  const [revoking, setRevoking] = useState<ScanningDevice>();
  const move = useDeviceMove(s);
  const [showRevoked, setShowRevoked] = useState(false);
  const [adding, setAdding] = useState<ScanRole>();
  const live = useSessionLive(s);
  const zone = useOrgTimeZone(s.orgId);
  const staffNames = new Map((live.staff.data?.items ?? []).map((p) => [p.id, p.name]));
  const fixes = useSessionFixes(s, live.staff.data?.items ?? [], {
    device: () => setDialog('add'),
    person: setAdding,
  });
  // Stacked layouts show open checks first, so the fix is seen before the setup.
  const stacked = useMediaQuery(BELOW_XL);
  const onTop = stacked && live.checks.some((c) => c.level !== 'info');
  const device = s.devices.find((d) => d.id === selected);
  const crumbs = [{ label: 'Scanning', to: '/admin/scanning' }, { label: s.name }];
  const active = s.status === 'active';
  const devices = s.devices.filter((d) => showRevoked || !d.revoked);
  const selection = useDeviceSelection(devices);
  const typeButton = useRef<HTMLButtonElement>(null);
  const devicesTitle = useRef<HTMLHeadingElement>(null);
  return (
    <>
      <PageHeader
        title={s.name}
        breadcrumbs={crumbs}
        meta={<SessionStatePill session={s} />}
        actions={
          canManage ? (
            <>
              {s.status !== 'ended' ? (
                <CustomerSheetButton
                  at={{ level: 'session', sessionId: s.id }}
                  name={s.name}
                  stored={s.settings.customer}
                  revision={s.updatedAt}
                />
              ) : null}
              <SessionActions
                session={s}
                onPair={() => setDialog('pair')}
                onDuplicate={() => onDuplicate(s)}
                onEnd={() => setDialog('end')}
              />
            </>
          ) : undefined
        }
      />
      {!active ? (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning-border bg-warning-subtle p-4">
          <p className="text-sm">
            {s.status === 'paused'
              ? 'Check-ins are paused on every device.'
              : 'This session has ended.'}
          </p>
          {canManage ? (
            <Button
              variant="outline"
              data-tour={s.status === 'paused' ? 'ss-resume' : undefined}
              loading={update.isPending}
              onClick={() => void update.mutateAsync({ status: 'active', revision: s.updatedAt })}
            >
              Resume
            </Button>
          ) : null}
        </div>
      ) : null}
      {setupNote.shown && setupNote.mark ? (
        <div className="mb-6">
          <CreatedCallout title={setupNote.mark} onDismiss={setupNote.dismiss} />
        </div>
      ) : null}
      <HoursBanner session={s} canManage={canManage} onDialog={setDialog} />
      <TwoPane
        aside={
          <>
            {canManage ? <SessionTonight sessionId={s.id} /> : null}
            {onTop ? null : <SessionChecks live={live} fixes={fixes} canManage={canManage} />}
            <SessionSummary session={s} onEdit={canManage ? () => setDialog('rules') : undefined} />
            <TrainingSection
              sessionId={s.id}
              requirePractice={requirePracticeOf(s)}
              canManage={canManage}
              onPrint={() => setDialog('kit')}
            />
          </>
        }
      >
        {onTop ? <SessionChecks live={live} fixes={fixes} canManage={canManage} /> : null}
        <SessionSetup
          session={s}
          live={live}
          canManage={canManage}
          adding={adding}
          setAdding={setAdding}
          onDialog={setDialog}
        />
        {canManage && selection.ids.length ? (
          <SelectionBar
            selection={selection}
            onChangeType={() => setDialog('type')}
            typeRef={typeButton}
          />
        ) : null}
        <section
          className="grid gap-4"
          aria-labelledby="session-devices-title"
          data-tour="ss-devices"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2
              id="session-devices-title"
              ref={devicesTitle}
              tabIndex={-1}
              className="flex items-center gap-2 text-base font-semibold"
            >
              Devices <Badge>{s.deviceCount}</Badge>
            </h2>
            {canManage && devices.length ? (
              <Button
                variant="ghost"
                size="sm"
                iconStart={<Plus aria-hidden />}
                disabled={!active}
                onClick={() => setDialog('add')}
              >
                Add device
              </Button>
            ) : null}
            {canManage && devices.some((d) => !d.revoked) && !selection.ids.length ? (
              <Button variant="ghost" size="sm" onClick={() => selection.setAll(true)}>
                Select all
              </Button>
            ) : null}
            {s.devices.some((d) => d.revoked) ? (
              <CheckboxField
                label="Show revoked devices"
                checked={showRevoked}
                onCheckedChange={(checked) => setShowRevoked(checked === true)}
              />
            ) : null}
          </div>
          {devices.length ? (
            <div className="grid min-w-0 gap-4 sm:grid-cols-2">
              {devices.map((d) => (
                <SelectableDevice key={d.id} device={d} selection={selection} canSelect={canManage}>
                  {isKioskRole(d.deviceRole) ? (
                    <KioskDeviceCard
                      device={d}
                      orgId={s.orgId}
                      sessionId={s.id}
                      stopped={s.status === 'ended'}
                      canManage={canManage}
                    />
                  ) : (
                    <DeviceCard
                      device={d}
                      stopped={s.status === 'ended'}
                      canManage={canManage}
                      ownerName={d.personalStaffId ? staffNames.get(d.personalStaffId) : undefined}
                      zone={zone}
                      onConfigure={() => setSelected(d.id)}
                    />
                  )}
                </SelectableDevice>
              ))}
            </div>
          ) : (
            <EmptyState
              art="scanner"
              title="Add your first device"
              action={
                canManage ? (
                  <Button onClick={() => setDialog('add')} disabled={!active}>
                    Add device
                  </Button>
                ) : undefined
              }
            />
          )}
        </section>
        <SessionActivity items={s.activity} timeZone={s.timeZone} />
        <HelpLog sessionId={s.id} timeZone={s.timeZone} />
      </TwoPane>
      {dialog === 'kit' ? (
        <PrintKitWizard
          session={s}
          readOnly={!canManage}
          requirePractice={requirePracticeOf(s)}
          onClose={() => setDialog(undefined)}
        />
      ) : null}
      {canManage && dialog === 'rules' ? (
        <SessionRulesDialog session={s} onClose={() => setDialog(undefined)} />
      ) : null}
      {canManage ? (
        <HoursDialogs
          session={s}
          dialog={dialog === 'hold-open' || dialog === 'hold-close' ? dialog : undefined}
          onClose={() => setDialog(undefined)}
        />
      ) : null}
      {canManage && dialog === 'add' ? (
        <AddDeviceDialog
          session={s}
          setup={setupNote.mark !== undefined}
          deviceNames={s.devices.map((d) => d.name)}
          onClose={() => setDialog(undefined)}
        />
      ) : null}
      {canManage && dialog === 'pair' ? (
        <PairSheet sessionId={s.id} session={s} onClose={() => setDialog(undefined)} />
      ) : null}
      {canManage && dialog === 'end' ? (
        <EndSessionDialog session={s} onClose={() => setDialog(undefined)} />
      ) : null}
      {device ? (
        <DeviceSheet
          key={device.id}
          device={device}
          session={s}
          canManage={canManage}
          onClose={() => setSelected(undefined)}
          onPair={() => {
            setSelected(undefined);
            setPairing(device.id);
          }}
          onRevoke={() => {
            setSelected(undefined);
            setRevoking(device);
          }}
          onReplace={() => move.start('replace', device, () => setSelected(undefined))}
          onRestore={() => move.start('restore', device, () => setSelected(undefined))}
        />
      ) : null}
      {canManage && dialog === 'type' && selection.selected.length ? (
        <DeviceTypeDialog
          sessionId={s.id}
          orgId={s.orgId}
          devices={selection.selected}
          onClose={(applied) => {
            setDialog(undefined);
            if (applied) selection.clear();
            // After the dialog unmounts: its own focus return runs on the next tick and finds
            // the bar (and its button) gone after an apply.
            setTimeout(() => (applied ? devicesTitle : typeButton).current?.focus(), 50);
          }}
        />
      ) : null}
      {canManage && pairing ? (
        <SessionPairDialog
          id={pairing}
          orgId={s.orgId}
          sessionId={s.id}
          onClose={() => setPairing(undefined)}
        />
      ) : null}
      {canManage ? move.dialog : null}
      {canManage && revoking ? (
        <SessionRevokeDialog device={revoking} onClose={() => setRevoking(undefined)} />
      ) : null}
    </>
  );
}
