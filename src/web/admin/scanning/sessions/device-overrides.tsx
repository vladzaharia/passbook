import type { ScanDeviceOverrides, ScanningSession } from '@/shared/contracts/scanning-sessions.ts';
import { IDENTIFY_LABEL, IDENTIFY_OPTIONS } from '../identify-copy.ts';
import { useNfcReaderOption } from '../reader-options.ts';
import { InheritSelect } from './surface-picker.tsx';

const READER_LABEL = { none: 'Camera', barcode: 'Hardware scanner', nfc: 'NFC' } as const;

export function DeviceOverrides({
  value,
  onChange,
  session,
  staffDevice = true,
}: {
  value: ScanDeviceOverrides;
  onChange: (v: ScanDeviceOverrides) => void;
  session: ScanningSession;
  /** Look up is for staff devices only: no control on a monitor. */
  staffDevice?: boolean;
}) {
  const nfc = useNfcReaderOption(session.orgId);
  function set<K extends keyof ScanDeviceOverrides>(
    key: K,
    next: ScanDeviceOverrides[K] | undefined,
  ) {
    const changed = { ...value };
    if (next === undefined) delete changed[key];
    else changed[key] = next;
    onChange(changed);
  }
  return (
    <div className="grid gap-4">
      <InheritSelect
        label="On scan, tap or entered code"
        value={value.flow ?? 'inherit'}
        sessionLabel={session.settings.flow === 'auto' ? 'Automatic check-in' : 'Review'}
        options={[
          { value: 'auto', label: 'Check in automatically' },
          { value: 'choose', label: 'Review before check-in' },
        ]}
        onChange={(v) => set('flow', v === 'inherit' ? undefined : (v as 'auto' | 'choose'))}
      />
      <InheritSelect
        label="Reader"
        value={value.reader ?? 'inherit'}
        sessionLabel={READER_LABEL[session.settings.reader]}
        options={[
          { value: 'none', label: 'Camera' },
          { value: 'barcode', label: 'Hardware / keyboard scanner' },
          nfc,
        ]}
        onChange={(v) =>
          set('reader', v === 'inherit' ? undefined : (v as 'none' | 'barcode' | 'nfc'))
        }
      />
      <InheritSelect
        label="Direction"
        value={value.direction ?? 'inherit'}
        sessionLabel={
          session.settings.direction === 'out'
            ? 'Exit'
            : session.settings.direction === 'in'
              ? 'Entry'
              : 'Automatic'
        }
        options={[
          { value: 'in', label: 'Entry only' },
          { value: 'out', label: 'Exit only' },
          { value: 'both', label: 'Automatic in / out' },
        ]}
        onChange={(v) =>
          set('direction', v === 'inherit' ? undefined : (v as 'in' | 'out' | 'both'))
        }
      />
      {staffDevice ? (
        <InheritSelect
          label={IDENTIFY_LABEL}
          value={value.identify ?? 'inherit'}
          sessionLabel={
            IDENTIFY_OPTIONS.find((o) => o.value === (session.settings.identify ?? 'off'))?.label ??
            'Off'
          }
          options={IDENTIFY_OPTIONS}
          onChange={(v) =>
            set('identify', v === 'inherit' ? undefined : (v as 'off' | 'allowed' | 'default'))
          }
        />
      ) : null}
      {(['lookup', 'showPhoto'] as const).map((key) => (
        <InheritSelect
          key={key}
          label={key === 'lookup' ? 'Name search' : 'Member photos'}
          value={value[key] === undefined ? 'inherit' : value[key] ? 'on' : 'off'}
          sessionLabel={(session.settings[key] ?? true) ? 'On' : 'Off'}
          options={[
            { value: 'on', label: 'On' },
            { value: 'off', label: 'Off' },
          ]}
          onChange={(v) => set(key, v === 'inherit' ? undefined : v === 'on')}
        />
      ))}
    </div>
  );
}
