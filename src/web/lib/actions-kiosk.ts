import type { LucideIcon } from 'lucide-react';
import { MonitorPause, MonitorPlay, MonitorSmartphone, RefreshCw, Settings2 } from 'lucide-react';
import { SCAN_PIN_ACTIONS } from './actions-scan-pin.ts';
import type { Tone } from './status.ts';

const a = (label: string, icon: LucideIcon, tone: Tone) => ({ label, icon, tone });

/** What an admin did to a kiosk, with the scan PIN actions. */
export const KIOSK_ACTIONS = {
  ...SCAN_PIN_ACTIONS,
  'print.claimed_rotate': a('Claimed print code replaced', RefreshCw, 'info'),
  'scan.kiosk.create': a('Kiosk added', MonitorSmartphone, 'success'),
  'scan.kiosk.update': a('Kiosk settings changed', Settings2, 'info'),
  'scan.kiosk.reload': a('Kiosk reloaded', RefreshCw, 'info'),
  'scan.device.pause': a('Kiosk paused', MonitorPause, 'warning'),
  'scan.device.resume': a('Kiosk resumed', MonitorPlay, 'success'),
};
