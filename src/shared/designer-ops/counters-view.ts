import { COUNTER_COPY } from '@/shared/copy/counters.ts';
import { type DesignDoc, type Dict, isRecord } from '@/shared/designer-ops/doc.ts';

export const STYLES = [
  'generic',
  'posterGeneric',
  'storeCard',
  'coupon',
  'eventTicket',
  'boardingPass',
];
export const COUNTER_MAX = 4;
export const SIZE_MIN = 1;
export const SIZE_MAX = 1000;
export const ID = /^[a-z][a-z0-9_]{0,31}$/;

export interface CounterView {
  id: string;
  input: string;
  /** A fixed size; per-pass sizes (`{ input }`) are shown, not edited here. */
  size: number | { input: string };
  label: string;
  tilt: boolean;
  art: boolean;
}

export const textOf = (id: string) => `{{pass.counters.${id}.text}}`;
export const counterMap = (doc: Pick<DesignDoc, 'manifest'>): Dict =>
  isRecord(doc.manifest.counters) ? doc.manifest.counters : {};

export function fieldLists(passJson: Dict): Dict[][] {
  return STYLES.flatMap((s) => {
    const dict = passJson[s];
    return isRecord(dict)
      ? Object.values(dict).flatMap((v) => (Array.isArray(v) ? [v.filter(isRecord) as Dict[]] : []))
      : [];
  });
}

/** The field a binding sets to "{n} left", if any. */
export function labelField(doc: DesignDoc, id: string): string | undefined {
  const bindings = Array.isArray(doc.manifest.bindings) ? doc.manifest.bindings : [];
  const hit = bindings.find(
    (b) => isRecord(b) && b.value === textOf(id) && isRecord(b.to) && !b.to.prop && !b.when,
  );
  return isRecord(hit) && isRecord(hit.to) && typeof hit.to.field === 'string'
    ? hit.to.field
    : undefined;
}

export function readCounters(doc: DesignDoc): CounterView[] {
  return Object.entries(counterMap(doc)).flatMap(([id, c]) => {
    if (!isRecord(c) || typeof c.input !== 'string') return [];
    const key = labelField(doc, id);
    const field = fieldLists(doc.passJson)
      .flat()
      .find((f) => f.key === key);
    const input = (isRecord(doc.manifest.inputs) ? doc.manifest.inputs.properties : undefined) as
      | Dict
      | undefined;
    const node = input?.[c.input];
    const label =
      typeof field?.label === 'string' && field.label
        ? field.label
        : isRecord(node) && typeof node['x-label'] === 'string'
          ? node['x-label']
          : id;
    return [
      {
        id,
        input: c.input,
        size: isRecord(c.size) ? { input: String(c.size.input) } : Number(c.size),
        label,
        tilt: c.tilt !== false,
        art: isRecord(c.art),
      },
    ];
  });
}

/** What a full counter reads on the pass: "10 left". */
export const leftText = (n: number) => COUNTER_COPY.left.replace('{n}', String(n));

export function slugOf(label: string, taken: readonly string[]): string {
  let base = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 28);
  if (!/^[a-z]/.test(base)) base = `c_${base}`.replace(/_$/, '');
  if (!ID.test(base)) base = 'count';
  let id = base;
  for (let n = 2; taken.includes(id); n++) id = `${base}_${n}`;
  return id;
}
