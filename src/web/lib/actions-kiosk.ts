import type { LucideIcon } from 'lucide-react';
import {
  Archive,
  ArchiveRestore,
  FileSignature,
  KeyRound,
  Lock,
  MonitorPause,
  MonitorPlay,
  MonitorSmartphone,
  RefreshCw,
  Settings2,
  Unplug,
  UserCheck,
  UserX,
} from 'lucide-react';
import { SCAN_PIN_ACTIONS } from './actions-scan-pin.ts';
import type { Tone } from './status.ts';

const a = (label: string, icon: LucideIcon, tone: Tone) => ({ label, icon, tone });

/** What an admin did to a kiosk, with the scan PIN actions. */
export const KIOSK_ACTIONS = {
  ...SCAN_PIN_ACTIONS,
  'scan.kiosk.create': a('Kiosk added', MonitorSmartphone, 'success'),
  'scan.kiosk.update': a('Kiosk settings changed', Settings2, 'info'),
  'scan.screen.network_update': a('Screen network changed', Settings2, 'info'),
  'scan.kiosk.reload': a('Kiosk reloaded', RefreshCw, 'info'),
  'scan.kiosk.admit': a('Guest admitted from the kiosk', UserCheck, 'info'),
  'scan.kiosk.approval_refused': a('Kiosk approval refused', UserX, 'warning'),
  'scan.screen.act': a('Screen act by staff', UserCheck, 'info'),
  'scan.screen.act_refused': a('Screen act refused', UserX, 'warning'),
  'scan.kiosk.unpair': a('Kiosk unpaired at the device', Unplug, 'warning'),
  'scanning.session_archive': a('Scanning session archived', Archive, 'neutral'),
  'scanning.session_restore': a('Scanning session restored', ArchiveRestore, 'info'),
  'scanning.device_type_change': a('Device type changed', Settings2, 'info'),
  'scan.kiosk.pin_lock_clear': a('Kiosk PIN lock lifted', Lock, 'info'),
  'scan_agreement.signature.read': a('Agreement signature viewed', FileSignature, 'neutral'),
  'scan.device.pause': a('Device paused', MonitorPause, 'warning'),
  'scan.device.resume': a('Device resumed', MonitorPlay, 'success'),
  'scan.device.join': a('Device joined with a code', MonitorSmartphone, 'success'),
  'scan.join_code.create': a('Join code created', KeyRound, 'info'),
  'scan.join_code.revoke': a('Join code revoked', KeyRound, 'warning'),
};
