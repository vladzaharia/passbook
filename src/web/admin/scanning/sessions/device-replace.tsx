import { QrCode, RefreshCw, Undo2 } from 'lucide-react';
import { useState } from 'react';
import type { z } from 'zod';
import type { CreateSessionDeviceSchema } from '@/shared/contracts/scan-kiosk-admin.ts';
import {
  CreatedScanningDeviceSchema,
  type CreateScanningDeviceSchema,
  type ScanningDevice,
  type ScanningSession,
} from '@/shared/contracts/scanning-sessions.ts';
import { SCAN_REPLACE_COPY as COPY } from '@/shared/copy/scan-replace.ts';
import { api } from '@/web/lib/api.ts';
import { Button } from '@/web/ui/index.ts';
import { kioskSettings } from '../kiosk/kiosk-state.ts';
import { createNamed, type ReplaceOps, withCleanup } from '../scanners/replace-api.ts';
import { ReplaceDialog, RestoreDialog } from '../scanners/replace-dialogs.tsx';

const CREATABLE = ['scan', 'customer', 'monitor'] as const;
const MOVABLE = [...CREATABLE, 'kiosk'] as const;

/** Replace needs a paired device, Restore a removed one; Console admin sign-in has neither. */
const movable = (d: ScanningDevice) =>
  d.signIn === 'paired' &&
  MOVABLE.some((r) => r === d.deviceRole) &&
  (d.deviceRole !== 'kiosk' || kioskSettings(d) !== null);
export const canReplace = (d: ScanningDevice) => movable(d) && d.paired && !d.revoked;
export const canRestore = (d: ScanningDevice) => movable(d) && d.revoked;

/** The create body for a copy of a session device: only what the create API takes. */
export function copyOfDevice(
  d: ScanningDevice,
  name: string,
): z.input<typeof CreateSessionDeviceSchema> {
  const kiosk = d.deviceRole === 'kiosk' ? kioskSettings(d) : null;
  if (kiosk) return { name, deviceRole: 'kiosk', kiosk };
  const role = CREATABLE.find((r) => r === d.deviceRole) ?? 'scan';
  const body: z.input<typeof CreateScanningDeviceSchema> = {
    name,
    deviceRole: role,
    overrides: d.overrides,
  };
  if (role !== 'scan') return body;
  return {
    ...body,
    ...(d.surface && d.surface !== 'auto' ? { surface: d.surface } : {}),
    ...(d.input ? { input: d.input } : {}),
    ...(d.nfcReader ? { nfcReader: d.nfcReader } : {}),
  };
}

/** Add device refuses these; the copy takes them in an edit right after. */
function staffFieldsOf(d: ScanningDevice) {
  if (d.deviceRole !== 'scan') return {};
  return {
    ...(d.ownership ? { ownership: d.ownership } : {}),
    ...(d.personalStaffId ? { personalStaffId: d.personalStaffId } : {}),
    ...(d.signInCeiling ? { signInCeiling: d.signInCeiling } : {}),
    ...(d.alerts ? { alerts: d.alerts } : {}),
    ...(d.coverage !== undefined ? { coverage: d.coverage } : {}),
  };
}

export function sessionOps(session: ScanningSession, device: ScanningDevice): ReplaceOps {
  return {
    create: (tempName) =>
      createNamed(tempName, async (name) => {
        const made = await api.post(
          `/api/v1/scanning-sessions/${encodeURIComponent(session.id)}/devices`,
          CreatedScanningDeviceSchema,
          copyOfDevice(device, name),
        );
        const staff = staffFieldsOf(device);
        if (Object.keys(staff).length)
          await withCleanup(made.id, () =>
            api.action(
              'PATCH',
              `/api/v1/scanning-sessions/${encodeURIComponent(session.id)}/devices/${encodeURIComponent(made.id)}`,
              staff,
            ),
          );
        return { id: made.id, name: made.name, mode: session.mode };
      }),
    rename: (id, name) =>
      api.action(
        'PATCH',
        `/api/v1/scanning-sessions/${encodeURIComponent(session.id)}/devices/${encodeURIComponent(id)}`,
        { name },
      ),
  };
}

type Move = { kind: 'replace' | 'restore'; device: ScanningDevice };

/** Replace and Restore for a device picked on the sheet: the dialogs the scanner page uses. */
export function useDeviceMove(session: ScanningSession) {
  const [move, setMove] = useState<Move>();
  const close = () => setMove(undefined);
  const scanner = move && { id: move.device.id, name: move.device.name, mode: session.mode };
  const dialog =
    move && scanner ? (
      move.kind === 'replace' ? (
        <ReplaceDialog scanner={scanner} ops={sessionOps(session, move.device)} onClose={close} />
      ) : (
        <RestoreDialog scanner={scanner} onClose={close} />
      )
    ) : null;
  return {
    /** Opens the dialog; `then` closes whatever launched it. */
    start: (kind: Move['kind'], device: ScanningDevice, then?: () => void) => {
      then?.();
      setMove({ kind, device });
    },
    dialog,
  };
}

/** The sheet's footer actions, in the same order the scanner page has them. */
export function DeviceActions({
  device,
  onPair,
  onRevoke,
  onReplace,
  onRestore,
}: {
  device: ScanningDevice;
  onPair: () => void;
  onRevoke: () => void;
  onReplace: () => void;
  onRestore: () => void;
}) {
  return (
    <div className="grid grid-cols-2 gap-3">
      {canRestore(device) ? (
        <Button className="col-span-2" iconStart={<Undo2 aria-hidden />} onClick={onRestore}>
          {COPY.restore}
        </Button>
      ) : null}
      {device.signIn === 'paired' && !device.revoked ? (
        <Button variant="outline" iconStart={<QrCode aria-hidden />} onClick={onPair}>
          {device.paired ? 'Pair again' : 'Pair device'}
        </Button>
      ) : null}
      {canReplace(device) ? (
        <Button variant="outline" iconStart={<RefreshCw aria-hidden />} onClick={onReplace}>
          {COPY.action}
        </Button>
      ) : null}
      {!device.revoked ? (
        <Button
          variant="ghost"
          className="col-span-2 text-danger"
          aria-label="Revoke device"
          onClick={onRevoke}
        >
          Revoke
        </Button>
      ) : null}
    </div>
  );
}
