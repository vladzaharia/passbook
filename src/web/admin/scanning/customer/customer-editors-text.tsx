import { ROUTES } from '@/shared/contracts/scan-customer.ts';
import { VERDICT_WORD_SLOTS, verdictWordIssue } from '@/shared/verdict-words.ts';
import { Input } from '@/web/ui/index.ts';
import { NumberField } from '@/web/ui/number-field.tsx';
import type { SelectOption } from '@/web/ui/select.tsx';
import { cap, type EditorProps, Pick, Row } from './customer-editors.tsx';
import { asRecord } from './draft.ts';
import { defaultWord } from './style-defaults.ts';

const SLOT_LABEL: Record<string, string> = {
  in: 'In',
  out: 'Out',
  value: 'Value',
  hold: 'Hold',
  desk: 'Desk',
};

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
    const current = v[slot];
    const next =
      session || typeof current === 'string' || current === undefined
        ? word
        : { ...asRecord(current), word };
    onChange({ ...v, [slot]: next === '' ? undefined : next });
  };
  return (
    <div className="flex flex-col gap-2">
      {VERDICT_WORD_SLOTS.map((slot) => {
        const word = wordOf(v[slot]);
        const issue = word ? verdictWordIssue(word, slot) : null;
        return (
          <div key={slot}>
            <Row label={SLOT_LABEL[slot] ?? slot} id={`wd-${slot}`}>
              <Input
                id={`wd-${slot}`}
                value={word}
                placeholder={wordOf(up[slot]) || defaultWord(style, slot)}
                maxLength={40}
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
          <Row label="Welcome" id="wd-welcome">
            <Input
              id="wd-welcome"
              maxLength={80}
              value={typeof v.welcome === 'string' ? v.welcome : ''}
              onChange={(e) => onChange({ ...v, welcome: e.target.value || undefined })}
            />
          </Row>
          <Row label="Refused" id="wd-refused">
            <Input
              id="wd-refused"
              maxLength={80}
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
  { value: 'none', label: 'None' },
  ...ROUTES.map((r) => ({ value: r, label: cap(r) })),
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
        label="Screen"
        value={arrow(route.arrow)}
        options={ARROW_OPTIONS}
        onChange={(next) =>
          onChange({ ...v, route: next === 'none' ? undefined : { ...route, arrow: next } })
        }
      />
      {route.arrow ? (
        <Row label="Lane" id="rt-lane">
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
        label="Desk"
        value={arrow(v.deskRoute)}
        options={ARROW_OPTIONS}
        onChange={pick('deskRoute')}
      />
      <Pick
        id="rt-hold"
        label="Hold"
        value={arrow(v.holdRoute)}
        options={ARROW_OPTIONS}
        onChange={pick('holdRoute')}
      />
      {rules > 0 ? <p className="text-sm text-fg-muted">{rules} page rules</p> : null}
    </div>
  );
}

export function TimingFields({ value, onChange }: EditorProps) {
  const v = asRecord(value);
  const secs = (key: string, fallback: number) =>
    typeof v[key] === 'number' ? (v[key] as number) / 1000 : fallback;
  const set = (key: string) => (n: number | null) =>
    onChange({ ...v, [key]: Math.round((n ?? 0) * 1000) });
  return (
    <div className="flex flex-col gap-2">
      <Row label="Accepted" id="tm-ok">
        <NumberField
          id="tm-ok"
          unit="s"
          min={1}
          max={15}
          value={secs('okMs', 4)}
          onValueChange={set('okMs')}
        />
      </Row>
      <Row label="Desk" id="tm-desk">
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
