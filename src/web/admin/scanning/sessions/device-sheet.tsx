import { RotateCcw } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import type { ScanInputPin, ScanningDevice } from '@/shared/contracts/scanning-sessions.ts';
import { SCAN_MONITOR_NO_LOCK_NOTE, SCAN_MONITOR_STAFF_NOTE } from '@/shared/copy/scan-setup.ts';
import { isCustomerScreenOf } from '@/shared/customer-screen.ts';
import { type StoredSurface, surfaceFor, wireSurface } from '@/shared/scan-surfaces.ts';
import { errorMessage } from '@/web/lib/errors.ts';
import { DiscardDialog } from '@/web/ui/alert-dialog.tsx';
import {
  Badge,
  Button,
  Callout,
  Form,
  FormField,
  Input,
  Sheet,
  SheetContent,
  useFormErrors,
} from '@/web/ui/index.ts';
import { useOrgTimeZone } from '../../settings/use-org-time-zone.ts';
import { CustomerSheetButton } from '../customer/customer-sheet-button.tsx';
import { useSwitchDeviceType, useUpdateSessionDevice } from './api.ts';
import { DeviceCapabilities } from './device-capabilities.tsx';
import { DeviceFollows, followable } from './device-follows.tsx';
import { DeviceNetwork } from './device-network.tsx';
import { DeviceOverrides } from './device-overrides.tsx';
import { DeviceActions } from './device-replace.tsx';
import { DeviceRequests } from './device-requests.tsx';
import { InputPinField } from './input-pin-field.tsx';
import type { SessionDetailData } from './session-live.ts';
import { SurfacePicker } from './surface-picker.tsx';

export function DeviceSheet({
  device,
  session,
  canManage,
  onClose,
  onPair,
  onRevoke,
  onReplace,
  onRestore,
}: {
  device: ScanningDevice;
  session: SessionDetailData;
  canManage: boolean;
  onClose: () => void;
  onPair: () => void;
  onRevoke: () => void;
  onReplace: () => void;
  onRestore: () => void;
}) {
  const formId = useId();
  const [discard, setDiscard] = useState(false);
  const [name, setName] = useState(device.name);
  // A device still stored as `auto` shows the layout it resolved to; a save writes that.
  const stored: Exclude<StoredSurface, 'auto'> =
    (device.surface === 'auto' ? (device.effectiveSurface ?? 'phone') : device.surface) ??
    (device.deviceRole === 'monitor' ? 'desk' : 'customer');
  const [surface, setSurface] = useState(stored);
  const storedInput: ScanInputPin = device.input ?? 'auto';
  const [input, setInput] = useState(storedInput);
  const [overrides, setOverrides] = useState(device.overrides);
  const [revision, setRevision] = useState(device.configRevision);
  // A screen save from this sheet moves the revision and the stored display: take both, keep the rest.
  // Only when the sheet saved from the revision this one holds; a change from elsewhere stays flagged.
  const [screenSaved, setScreenSaved] = useState(false);
  useEffect(() => {
    if (!screenSaved || device.configRevision === revision) return;
    setRevision(device.configRevision);
    setOverrides((o) => ({ ...o, display: device.overrides.display }));
    setScreenSaved(false);
  }, [screenSaved, device.configRevision, device.overrides.display, revision]);
  const [error, setError] = useState('');
  const save = useUpdateSessionDevice(session.id, device.id);
  const switchType = useSwitchDeviceType(session.id, device.id);
  const orgZone = useOrgTimeZone(session.orgId);
  const sessionZone = session.timeZone || orgZone;
  const changed = device.configRevision !== revision && !screenSaved;
  const dirty =
    name !== device.name ||
    surface !== stored ||
    input !== storedInput ||
    JSON.stringify(overrides) !== JSON.stringify(device.overrides);
  // The surface the server will resolve for this choice and these capabilities.
  const choice = wireSurface(surface);
  const layout = choice ? surfaceFor(choice, device.capabilities) : 'customer';
  const check = useFormErrors({ name: name.trim() ? undefined : 'Enter a name.' });
  async function submit() {
    if (changed || device.revoked || !dirty) return undefined;
    setError('');
    try {
      // A scan surface leaves `follows` out: the server keeps the stored ids, inert, for a flip back.
      // `reader` is read-only since I1; I5 removes its select.
      const { reader: _reader, ...written } = overrides;
      const { follows: _follows, ...scanOverrides } = written;
      let next = revision;
      // A layout change is a type change: the type route, never the PATCH.
      if (choice && surface !== stored) {
        const switched = await switchType.mutateAsync({
          type: choice === 'operator' ? 'operator' : 'scanner',
          revision,
        });
        next = switched.configRevision;
        setRevision(next);
      }
      const rest = {
        ...(name.trim() !== device.name ? { name: name.trim() } : {}),
        ...(input !== storedInput ? { input } : {}),
        ...(JSON.stringify(overrides) !== JSON.stringify(device.overrides)
          ? { overrides: layout === 'customer' ? written : scanOverrides }
          : {}),
      };
      if (Object.keys(rest).length > 0) await save.mutateAsync({ ...rest, revision: next });
      onClose();
      return 'saved' as const;
    } catch (cause) {
      setError(errorMessage(cause));
      return 'failed' as const;
    }
  }
  return (
    <>
      <Sheet
        open
        onOpenChange={(open) => {
          if (!open) {
            if (dirty) setDiscard(true);
            else onClose();
          }
        }}
      >
        <SheetContent
          title={`${canManage ? 'Configure' : 'Device'} ${device.name}`}
          className="sm:w-[440px]"
          footer={
            canManage ? (
              <>
                <Button
                  type="submit"
                  form={formId}
                  loading={save.isPending || switchType.isPending}
                  disabled={!dirty || changed || device.revoked}
                >
                  Save device
                </Button>
                <DeviceActions
                  device={device}
                  onPair={onPair}
                  onRevoke={onRevoke}
                  onReplace={onReplace}
                  onRestore={onRestore}
                />
              </>
            ) : null
          }
        >
          <Form {...check.form} id={formId} className="grid gap-6 p-4" onValid={submit}>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={device.online && !device.revoked ? 'success' : 'neutral'}>
                {device.revoked
                  ? 'Revoked'
                  : device.online
                    ? 'Online'
                    : device.paired
                      ? 'Offline'
                      : 'Needs pairing'}
              </Badge>
              {device.signIn === 'admin' ? <Badge>Administrator sign-in</Badge> : null}
            </div>
            <DeviceCapabilities capabilities={device.capabilities} />
            {changed || error ? (
              <Callout tone={changed ? 'warning' : 'danger'}>
                {changed ? 'Device settings changed elsewhere.' : error}
                <Button
                  variant="link"
                  onClick={() => {
                    setName(device.name);
                    setSurface(stored);
                    setInput(storedInput);
                    setOverrides(device.overrides);
                    setRevision(device.configRevision);
                    setError('');
                  }}
                >
                  Reload settings
                </Button>
              </Callout>
            ) : null}
            <fieldset disabled={!canManage} className="grid min-w-0 gap-6">
              <legend className="sr-only">Device settings</legend>
              <FormField label="Device name" required error={check.errors.name}>
                {(p) => (
                  <Input
                    {...p}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    maxLength={40}
                  />
                )}
              </FormField>
              {device.deviceRole === 'scan' ? (
                <SurfacePicker
                  value={surface}
                  onChange={setSurface}
                  capabilities={device.capabilities}
                  staffOnly
                />
              ) : null}
              {device.deviceRole === 'scan' && device.paired ? (
                <DeviceRequests
                  scannerId={device.id}
                  name={device.name}
                  timeZone={sessionZone}
                  canManage={canManage}
                />
              ) : null}
              {device.deviceRole === 'scan' ? (
                <InputPinField value={input} onChange={setInput} />
              ) : null}
              {layout !== 'customer' ? (
                <section className="grid gap-4 border-t border-border pt-4">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold">Device overrides</h2>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={!Object.keys(overrides).length}
                      iconStart={<RotateCcw aria-hidden />}
                      onClick={() => setOverrides({})}
                    >
                      Reset
                    </Button>
                  </div>
                  <DeviceOverrides
                    value={overrides}
                    onChange={setOverrides}
                    session={session}
                    staffDevice={device.deviceRole === 'scan'}
                  />
                  {device.deviceRole === 'monitor' &&
                  (overrides.monitorAudience ?? session.settings.monitorAudience) === 'staff' ? (
                    <p className="text-sm text-fg-muted">
                      {SCAN_MONITOR_STAFF_NOTE}
                      {device.screenNetwork?.length === 0 ? ` ${SCAN_MONITOR_NO_LOCK_NOTE}` : ''}
                    </p>
                  ) : null}
                </section>
              ) : (
                <>
                  {canManage &&
                  device.paired &&
                  !device.revoked &&
                  isCustomerScreenOf(device.deviceRole, device.overrides.display?.arrangement) ? (
                    <CustomerSheetButton
                      at={{ level: 'device', sessionId: session.id, deviceId: device.id }}
                      name={device.name}
                      stored={device.overrides}
                      revision={device.configRevision}
                      onSaved={() => setScreenSaved(device.configRevision === revision)}
                    />
                  ) : null}
                  <DeviceFollows
                    value={overrides}
                    onChange={setOverrides}
                    scanners={followable(session.devices)}
                  />
                </>
              )}
            </fieldset>
          </Form>
          {device.screenNetwork !== undefined ? (
            <div className="px-4 pb-4">
              <DeviceNetwork
                sessionId={session.id}
                deviceId={device.id}
                cidrs={device.screenNetwork}
                canManage={canManage && !device.revoked}
              />
            </div>
          ) : null}
        </SheetContent>
      </Sheet>
      <DiscardDialog open={discard} onOpenChange={setDiscard} onDiscard={onClose} />
    </>
  );
}
