import { ROUTES } from '@/shared/contracts/scan-customer.ts';
import {
  CUSTOMER_ROUTE_NAMES,
  CUSTOMER_WORD_SLOT_NAMES,
  CUSTOMER_FIELD_NAMES as F,
} from '@/shared/copy/scan-customer.ts';
import {
  VERDICT_LINE_MAX_CHARS,
  VERDICT_WORD_MAX_CHARS,
  VERDICT_WORD_SLOTS,
  verdictWordIssue,
} from '@/shared/verdict-words.ts';
import { Input } from '@/web/ui/index.ts';
import { NumberField } from '@/web/ui/number-field.tsx';
import type { SelectOption } from '@/web/ui/select.tsx';
import { type EditorProps, Pick, Row } from './customer-editors.tsx';
import { asRecord } from './draft.ts';
import { defaultWord } from './style-defaults.ts';

const wordOf = (slot: unknown): string =>
  typeof slot === 'string'
    ? slot
    : typeof asRecord(slot).word === 'string'
      ? (asRecord(slot).word as string)
      : '';

export function WordsFields({
  value,
  onChange,
  session,
  parent,
  style,
}: EditorProps & { session: boolean; parent?: unknown; style: string }) {
  const v = asRecord(value);
  const up = asRecord(parent);
  const write = (slot: string, word: string) => {
    if (session) return onChange({ ...v, [slot]: word === '' ? undefined : word });
    // A scanner, setup or device stores `{word}`, beside any icon or sub the slot already holds.
    const { word: _old, ...rest } = asRecord(v[slot]);
    const next = word === '' ? rest : { ...rest, word };
    return onChange({ ...v, [slot]: Object.keys(next).length ? next : undefined });
  };
  return (
    <div className="flex flex-col gap-2">
      {VERDICT_WORD_SLOTS.map((slot) => {
        const word = wordOf(v[slot]);
        const issue = word ? verdictWordIssue(word, slot) : null;
        return (
          <div key={slot}>
            <Row label={CUSTOMER_WORD_SLOT_NAMES[slot]} id={`wd-${slot}`}>
              <Input
                id={`wd-${slot}`}
                value={word}
                placeholder={wordOf(up[slot]) || defaultWord(style, slot)}
                maxLength={VERDICT_WORD_MAX_CHARS}
                aria-invalid={issue ? true : undefined}
                onChange={(e) => write(slot, e.target.value)}
              />
            </Row>
            {issue ? <p className="mt-1 pl-[8.75rem] text-xs text-danger">{issue}</p> : null}
          </div>
        );
      })}
      {session ? (
        <>
          <Row label={F.welcome} id="wd-welcome">
            <Input
              id="wd-welcome"
              maxLength={VERDICT_LINE_MAX_CHARS}
              value={typeof v.welcome === 'string' ? v.welcome : ''}
              onChange={(e) => onChange({ ...v, welcome: e.target.value || undefined })}
            />
          </Row>
          <Row label={F.refused} id="wd-refused">
            <Input
              id="wd-refused"
              maxLength={VERDICT_LINE_MAX_CHARS}
              value={typeof v.refusedLine === 'string' ? v.refusedLine : ''}
              onChange={(e) => onChange({ ...v, refusedLine: e.target.value || undefined })}
            />
          </Row>
        </>
      ) : null}
    </div>
  );
}

const ARROW_OPTIONS: SelectOption[] = [
  { value: 'none', label: F.none },
  ...ROUTES.map((r) => ({ value: r, label: CUSTOMER_ROUTE_NAMES[r] })),
];

export function RoutesFields({ value, onChange }: EditorProps) {
  const v = asRecord(value);
  const route = asRecord(v.route);
  const rules = Array.isArray(v.routes) ? v.routes.length : 0;
  const arrow = (x: unknown) => (typeof x === 'string' ? x : 'none');
  const lane = typeof route.lane === 'string' ? route.lane : '';
  const pick = (key: 'deskRoute' | 'holdRoute') => (next: string) =>
    onChange({ ...v, [key]: next === 'none' ? null : next });
  return (
    <div className="flex flex-col gap-2">
      <Pick
        id="rt-screen"
        label={F.screen}
        value={arrow(route.arrow)}
        options={ARROW_OPTIONS}
        onChange={(next) =>
          onChange({ ...v, route: next === 'none' ? undefined : { ...route, arrow: next } })
        }
      />
      {route.arrow ? (
        <Row label={F.lane} id="rt-lane">
          <Input
            id="rt-lane"
            maxLength={20}
            value={lane}
            onChange={(e) =>
              onChange({ ...v, route: { ...route, lane: e.target.value || undefined } })
            }
          />
        </Row>
      ) : null}
      <Pick
        id="rt-desk"
        label={F.desk}
        value={arrow(v.deskRoute)}
        options={ARROW_OPTIONS}
        onChange={pick('deskRoute')}
      />
      <Pick
        id="rt-hold"
        label={F.hold}
        value={arrow(v.holdRoute)}
        options={ARROW_OPTIONS}
        onChange={pick('holdRoute')}
      />
      {rules > 0 ? (
        <p className="text-sm text-fg-muted">{F.pageRules.replace('{n}', String(rules))}</p>
      ) : null}
    </div>
  );
}

export function TimingFields({ value, onChange }: EditorProps) {
  const v = asRecord(value);
  const secs = (key: string, fallback: number) =>
    typeof v[key] === 'number' ? (v[key] as number) / 1000 : fallback;
  // A cleared field drops its key and inherits; 0 ms is not a dwell the server takes.
  const set = (key: string) => (n: number | null) => {
    const { [key]: _gone, ...rest } = v;
    onChange(n === null ? rest : { ...rest, [key]: Math.round(n * 1000) });
  };
  return (
    <div className="flex flex-col gap-2">
      <Row label={F.accepted} id="tm-ok">
        <NumberField
          id="tm-ok"
          unit="s"
          min={1}
          max={15}
          value={secs('okMs', 4)}
          onValueChange={set('okMs')}
        />
      </Row>
      <Row label={F.desk} id="tm-desk">
        <NumberField
          id="tm-desk"
          unit="s"
          min={2}
          max={20}
          value={secs('seeDeskMs', 8)}
          onValueChange={set('seeDeskMs')}
        />
      </Row>
    </div>
  );
}
