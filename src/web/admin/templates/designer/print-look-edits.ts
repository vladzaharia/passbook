import type { SlotEdit as LayoutEdit } from '@/passkit/print/layout-edits.ts';
import { evaluate, exprReferences } from '@/passkit/template/expr.ts';
import type { Json, Personalization, TemplateManifest } from '@/passkit/types.ts';

type Dict = Record<string, unknown>;
export type FieldValue = string | readonly string[];

const SAMPLE = 'Sample';
const dict = (v: unknown): Dict =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Dict) : {};

/** The key a text or expression binding is drawn under: the engine reads template fields. */
export const editField = (slot: string) => `edit_${slot.replace(/[^A-Za-z0-9_-]/g, '_')}`;

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

const fieldValues = (passJson: Dict | null | undefined): Map<string, string> => {
  const out = new Map<string, string>();
  for (const group of [
    'headerFields',
    'primaryFields',
    'secondaryFields',
    'auxiliaryFields',
    'backFields',
  ])
    for (const f of list(passJson?.[group])) {
      const { key, value } = dict(f);
      if (typeof key === 'string' && (typeof value === 'string' || typeof value === 'number'))
        out.set(key, String(value));
    }
  return out;
};

function exprValue(expr: string, lookups: Dict): FieldValue | undefined {
  try {
    const input: Personalization = Object.fromEntries(
      exprReferences(expr).inputs.map((k) => [k, SAMPLE]),
    );
    const v: Json | undefined = evaluate(expr, {
      input,
      lookups: lookups as NonNullable<TemplateManifest['lookups']>,
    });
    if (Array.isArray(v)) {
      const items = v.filter((x) => typeof x === 'string' || typeof x === 'number').map(String);
      return items.length > 0 ? items : undefined;
    }
    return typeof v === 'string' || typeof v === 'number' ? String(v) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * `custom.slots` as the engine's edits and the content they need: a role binds directly; a field
 * reads the pass's own value; literal text and expressions are drawn as fields of their own.
 */
export function editsOf(
  slots: Dict,
  passJson: Dict | null | undefined,
  lookups: Dict,
): { edits: Map<string, LayoutEdit>; fields: Record<string, FieldValue> } {
  const edits = new Map<string, LayoutEdit>();
  const fields: Record<string, FieldValue> = {};
  const own = fieldValues(passJson);
  for (const [id, raw] of Object.entries(slots)) {
    const e = dict(raw);
    const edit: LayoutEdit = {};
    if (e.hide === true) edit.hide = true;
    const key = editField(id);
    if (typeof e.role === 'string') edit.bind = { role: e.role };
    else if (typeof e.field === 'string') {
      edit.bind = { field: e.field };
      fields[e.field] = own.get(e.field) ?? SAMPLE;
    } else if (typeof e.text === 'string') {
      edit.bind = { field: key };
      fields[key] = e.text;
    } else if (typeof e.expr === 'string') {
      const value = exprValue(e.expr, lookups);
      if (value !== undefined) {
        edit.bind = { field: key };
        fields[key] = value;
      }
    }
    if (typeof e.label === 'string') edit.label = e.label;
    edits.set(id, edit);
  }
  return { edits, fields };
}
