import { useEffect, useRef, useState } from 'react';
import type { KioskDeviceSettings } from '@/shared/contracts/scan-kiosk.ts';
import type { ScanningDevice } from '@/shared/contracts/scanning-sessions.ts';
import { BRIGHTNESS_COPY } from '@/shared/copy/screen-brightness.ts';
import { isApiError } from '@/web/lib/errors.ts';
import {
  Callout,
  FieldGroup,
  FormDialog,
  FormField,
  Input,
  NumberField,
  SwitchRow,
  toast,
  useFormErrors,
} from '@/web/ui/index.ts';
import { BrightnessEditor } from '@/web/ui/settings/brightness-editor.tsx';
import { WeekGrid } from '@/web/ui/week-grid/week-grid.tsx';
import { DEFAULT_HOURS } from '../sessions/session-hours.ts';
import { useUpdateKiosk } from './kiosk-api.ts';
import {
  type KioskSettingsDraft,
  kioskDirty,
  kioskDraft,
  kioskPatch,
  kioskProblems,
} from './kiosk-settings-draft.ts';
import { PATH_LABELS } from './kiosk-state.ts';

/** Edits the kiosk's settings; sends the revision it opened on, so a stale form is refused. */
export function KioskSettingsDialog({
  sessionId,
  device,
  settings,
  timeZone,
  open,
  onOpenChange,
}: {
  sessionId: string;
  device: ScanningDevice;
  settings: KioskDeviceSettings;
  timeZone: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const update = useUpdateKiosk(sessionId, device.id);
  const [base, setBase] = useState(() => ({
    at: device.configRevision,
    draft: kioskDraft(settings),
  }));
  const [draft, setDraft] = useState<KioskSettingsDraft>(base.draft);
  const [conflict, setConflict] = useState(false);
  const set = (patch: Partial<KioskSettingsDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const problems = kioskProblems(draft);
  const check = useFormErrors(problems);
  // The baseline is what the device holds when the dialog opens, not when the page mounted.
  const latest = useRef({ device, settings });
  latest.current = { device, settings };
  useEffect(() => {
    if (!open) return;
    const fresh = kioskDraft(latest.current.settings);
    setBase({ at: latest.current.device.configRevision, draft: fresh });
    setDraft(fresh);
    setConflict(false);
  }, [open]);
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`${device.name} settings`}
      size="lg"
      dirty={kioskDirty(draft, base.draft)}
      check={check}
      submitLabel="Save"
      busy={update.isPending}
      notice={
        conflict ? (
          <Callout tone="warning">
            Changed elsewhere. Close and reopen to see the current settings.
          </Callout>
        ) : null
      }
      onSubmit={async () => {
        try {
          await update.mutateAsync({
            revision: base.at,
            kiosk: kioskPatch(draft, base.draft, settings),
          });
        } catch (cause) {
          if (isApiError(cause) && cause.status === 409) setConflict(true);
          throw cause;
        }
        toast.success('Kiosk settings saved');
        onOpenChange(false);
      }}
    >
      <div className="grid gap-4">
        <FieldGroup title="Ways in">
          <div className="grid gap-3">
            {PATH_LABELS.filter(([key]) => key !== 'walkIn').map(([key, label]) => (
              <SwitchRow
                key={key}
                label={label}
                checked={draft.entries[key]}
                onCheckedChange={(on) => set({ entries: { ...draft.entries, [key]: on } })}
              />
            ))}
            <div className="flex items-center justify-between text-sm">
              <span>Walk-in</span>
              <span className="text-fg-muted">{draft.entries.walkIn ? 'On' : 'Off'}</span>
            </div>
            {check.errors.entries ? (
              <p role="alert" className="text-sm text-danger">
                {check.errors.entries}
              </p>
            ) : null}
          </div>
        </FieldGroup>
        <FieldGroup title="Hours">
          <SwitchRow
            label="Own hours"
            checked={draft.hoursOn}
            onCheckedChange={(on) => set({ hoursOn: on, hours: draft.hours ?? DEFAULT_HOURS })}
          />
          {draft.hoursOn ? (
            <WeekGrid
              label="Kiosk hours"
              mergeKey="kiosk-hours"
              hours={draft.hours}
              onChange={(hours) => set({ hours })}
            />
          ) : null}
          {check.errors.hours ? (
            <p role="alert" className="text-sm text-danger">
              {check.errors.hours}
            </p>
          ) : null}
        </FieldGroup>
        <FieldGroup title="Staffed hours">
          <SwitchRow
            label="Own staffed hours"
            checked={draft.staffedOn}
            onCheckedChange={(on) =>
              set({ staffedOn: on, staffed: draft.staffed ?? DEFAULT_HOURS })
            }
          />
          {draft.staffedOn ? (
            <WeekGrid
              label="Staffed hours"
              mergeKey="kiosk-staffed"
              hours={draft.staffed}
              onChange={(staffed) => set({ staffed })}
            />
          ) : null}
          {check.errors.staffed ? (
            <p role="alert" className="text-sm text-danger">
              {check.errors.staffed}
            </p>
          ) : null}
        </FieldGroup>
        <FieldGroup title="Help and idle">
          <div className="grid gap-4">
            <FormField label="Unstaffed help text" error={check.errors.unstaffedText}>
              {(p) => (
                <Input
                  {...p}
                  value={draft.unstaffedText}
                  maxLength={80}
                  onChange={(e) => set({ unstaffedText: e.target.value })}
                />
              )}
            </FormField>
            <div className="flex flex-wrap gap-4">
              <FormField label="Warn after" error={check.errors.warnS}>
                {(p) => (
                  <NumberField
                    {...p}
                    unit="s"
                    value={draft.warnS}
                    onValueChange={(warnS) => set({ warnS })}
                  />
                )}
              </FormField>
              <FormField label="Reset after" error={check.errors.resetS}>
                {(p) => (
                  <NumberField
                    {...p}
                    unit="s"
                    value={draft.resetS}
                    onValueChange={(resetS) => set({ resetS })}
                  />
                )}
              </FormField>
            </div>
          </div>
        </FieldGroup>
        <FieldGroup title="Sound" onlyFieldLabel="Sound">
          <SwitchRow
            label="Sound"
            checked={draft.sound}
            onCheckedChange={(sound) => set({ sound })}
          />
        </FieldGroup>
        <FieldGroup title={BRIGHTNESS_COPY.section}>
          <BrightnessEditor
            value={draft.brightness}
            error={check.errors.brightness}
            source={settings.brightness ? 'device' : 'default'}
            timeZone={timeZone}
            onChange={(brightness) => set({ brightness })}
          />
        </FieldGroup>
      </div>
    </FormDialog>
  );
}
