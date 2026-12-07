import type { ReactNode } from 'react';
import {
  MAX_SCREEN_MODULES,
  type ScreenModule,
  VERDICT_ARROWS,
  VERDICT_LAYOUTS,
} from '@/shared/contracts/scan-customer-display.ts';
import { CUSTOMER_VERDICT_STYLE_NAMES } from '@/shared/copy/scan-customer.ts';
import { Input } from '@/web/ui/index.ts';
import { Label } from '@/web/ui/label.tsx';
import { Select, type SelectOption } from '@/web/ui/select.tsx';
import { ModulesEditor } from '@/web/ui/settings/index.ts';
import { SwitchRow } from '@/web/ui/switch-row.tsx';
import { asRecord } from './draft.ts';

export interface EditorProps {
  value: unknown;
  onChange: (value: unknown) => void;
}

export const opts = (
  values: readonly string[],
  names: Record<string, string> = {},
): SelectOption[] => values.map((value) => ({ value, label: names[value] ?? cap(value) }));
export const cap = (s: string) => (s.charAt(0).toUpperCase() + s.slice(1)).replace(/-/g, ' ');

export function Row({ label, id, children }: { label: string; id: string; children: ReactNode }) {
  return (
    <div className="grid min-h-9 grid-cols-[8rem_minmax(0,1fr)] items-center gap-3">
      <Label htmlFor={id}>{label}</Label>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

export function Pick({
  id,
  label,
  value,
  options,
  onChange,
}: {
  id: string;
  label: string;
  value: string | undefined;
  options: readonly SelectOption[];
  onChange: (v: string) => void;
}) {
  return (
    <Row label={label} id={id}>
      <Select id={id} options={options} value={value} onValueChange={onChange} className="w-full" />
    </Row>
  );
}

const MODULE_NAMES: Record<ScreenModule['kind'], string> = {
  accepted: 'Accepted passes',
  howto: 'How to scan',
  hours: 'Hours',
  event: 'Event',
  getPass: 'Get a pass',
  message: 'Message',
  wifi: 'Wi-Fi',
  help: 'Help',
};
const MODULE_DEFAULTS: { [K in ScreenModule['kind']]: Extract<ScreenModule, { kind: K }> } = {
  accepted: { kind: 'accepted', on: false, position: 'auto', show: 'art' },
  howto: { kind: 'howto', on: false, position: 'auto', motion: 'full' },
  hours: { kind: 'hours', on: false, position: 'auto' },
  event: { kind: 'event', on: false, position: 'auto' },
  getPass: { kind: 'getPass', on: false, position: 'auto' },
  message: { kind: 'message', on: false, position: 'auto', text: '' },
  wifi: { kind: 'wifi', on: false, position: 'auto', network: '', key: '', qr: true },
  help: { kind: 'help', on: false, position: 'auto' },
};

export function ModulesFields({ value, onChange }: EditorProps) {
  const stored = (Array.isArray(value) ? value : []) as ScreenModule[];
  const find = (kind: ScreenModule['kind']) => stored.find((m) => m.kind === kind);
  const patch = (kind: ScreenModule['kind'], change: Partial<ScreenModule>) => {
    const current = find(kind) ?? MODULE_DEFAULTS[kind];
    const next = { ...current, ...change } as ScreenModule;
    const rest = stored.filter((m) => m.kind !== kind);
    const at = stored.findIndex((m) => m.kind === kind);
    const list = at < 0 ? [...rest, next] : stored.map((m) => (m.kind === kind ? next : m));
    onChange(list.slice(0, MAX_SCREEN_MODULES));
  };
  const message = find('message');
  const wifi = find('wifi');
  return (
    <div className="flex flex-col gap-4">
      <ModulesEditor
        label="Modules"
        rows={(Object.keys(MODULE_NAMES) as ScreenModule['kind'][]).map((kind) => ({
          key: kind,
          label: MODULE_NAMES[kind],
          on: find(kind)?.on ?? false,
        }))}
        onChange={(key, on) => patch(key as ScreenModule['kind'], { on })}
      />
      {message?.kind === 'message' && message.on ? (
        <Input
          aria-label="Message"
          maxLength={80}
          value={message.text}
          onChange={(e) => patch('message', { text: e.target.value })}
        />
      ) : null}
      {wifi?.kind === 'wifi' && wifi.on ? (
        <div className="flex flex-col gap-2">
          <Input
            aria-label="Network"
            maxLength={32}
            value={wifi.network}
            onChange={(e) => patch('wifi', { network: e.target.value })}
          />
          <Input
            aria-label="Key"
            maxLength={63}
            value={wifi.key}
            onChange={(e) => patch('wifi', { key: e.target.value })}
          />
          <SwitchRow
            label="QR code"
            checked={wifi.qr}
            onCheckedChange={(qr) => patch('wifi', { qr })}
          />
        </div>
      ) : null}
    </div>
  );
}

const FILLS = [
  { value: 'wash', label: 'Wash' },
  { value: 'sheet', label: 'Sheet' },
];
const SIZES = [
  { value: 'normal', label: 'Normal' },
  { value: 'hero', label: 'Hero' },
];
const ROUTE_STYLES = [
  { value: 'arrow', label: 'Arrow' },
  { value: 'rail', label: 'Rail' },
];

export function VerdictFields({ value, onChange }: EditorProps) {
  const v = asRecord(value);
  const set = (key: string, next: unknown) => onChange({ ...v, [key]: next });
  const str = (key: string) => (typeof v[key] === 'string' ? (v[key] as string) : undefined);
  return (
    <div className="flex flex-col gap-2">
      <Pick
        id="vd-style"
        label="Style"
        value={str('style')}
        onChange={(x) => set('style', x)}
        options={opts(Object.keys(CUSTOMER_VERDICT_STYLE_NAMES), CUSTOMER_VERDICT_STYLE_NAMES)}
      />
      <Pick
        id="vd-layout"
        label="Layout"
        value={str('layout')}
        onChange={(x) => set('layout', x)}
        options={opts(VERDICT_LAYOUTS)}
      />
      <Pick
        id="vd-arrows"
        label="Arrows"
        value={str('arrows')}
        onChange={(x) => set('arrows', x)}
        options={opts(VERDICT_ARROWS)}
      />
      <Pick
        id="vd-fill"
        label="Fill"
        value={str('fill')}
        onChange={(x) => set('fill', x)}
        options={FILLS}
      />
      <Pick
        id="vd-size"
        label="Glyph"
        value={str('glyphSize')}
        onChange={(x) => set('glyphSize', x)}
        options={SIZES}
      />
      <Pick
        id="vd-route"
        label="Route"
        value={str('routeStyle')}
        onChange={(x) => set('routeStyle', x)}
        options={ROUTE_STYLES}
      />
      <SwitchRow
        label="Capitals"
        checked={v.caps === true}
        onCheckedChange={(caps) => set('caps', caps)}
      />
    </div>
  );
}
