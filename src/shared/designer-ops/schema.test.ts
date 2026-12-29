import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { GroupedOpSchema, OP_AREAS, OP_SCHEMAS, OpSchema } from './index.ts';
import type { Op } from './types.ts';

const asset = { name: 'a.png', slot: 'icon', scale: 1, size: 10 } as const;
const input = {
  name: 'tier',
  label: 'Tier',
  type: 'text',
  required: false,
  default: '',
  sample: '',
} as const;

/** One valid op per variant. Typed `Record<Op['op'], Op>`: a new variant fails to compile here. */
const EXAMPLES: Record<Op['op'], Op> = {
  meta: { op: 'meta', name: 'Pass' },
  style: { op: 'style', style: 'storeCard' },
  poster: { op: 'poster', on: true },
  target: { op: 'target', target: 'poster' },
  'poster-repair': { op: 'poster-repair' },
  'pass-prop': { op: 'pass-prop', key: 'description', value: 'x' },
  'dict-prop': { op: 'dict-prop', key: 'foo', value: 1 },
  'field-add': { op: 'field-add', group: 'headerFields' },
  'field-remove': { op: 'field-remove', key: 'a' },
  'field-move': { op: 'field-move', key: 'a', group: 'backFields', index: 0 },
  'field-nudge': { op: 'field-nudge', key: 'a', delta: 1 },
  'field-set': { op: 'field-set', key: 'a', patch: { label: 'A' } },
  'field-value': { op: 'field-value', key: 'a', value: 'v' },
  'field-key': { op: 'field-key', key: 'a', to: 'b' },
  'field-source': {
    op: 'field-source',
    key: 'a',
    source: { kind: 'input', name: 'n' },
    optional: false,
  },
  'field-link': { op: 'field-link', key: 'a', on: true, optional: false },
  'input-add': { op: 'input-add', spec: input },
  'input-set': { op: 'input-set', name: 'tier', patch: { label: 'T' } },
  'input-remove': { op: 'input-remove', name: 'tier' },
  'sample-set': { op: 'sample-set', sample: { tier: 'gold' } },
  'input-move': { op: 'input-move', name: 'tier', to: 1 },
  display: { op: 'display', part: 'title', expr: '{{tier}}' },
  barcode: {
    op: 'barcode',
    settings: {
      enabled: true,
      format: 'PKBarcodeFormatQR',
      message: { kind: 'scanCode' },
      altText: { kind: 'static' },
      staticMessage: '',
      staticAlt: '',
    },
  },
  'scan-lookup': { op: 'scan-lookup', input: 'tier' },
  'profile-checks': { op: 'profile-checks', checks: [] },
  'scan-rolling': { op: 'scan-rolling', interval: 300 },
  'live-code': { op: 'live-code', anchor: 'top-left' },
  list: { op: 'list', key: 'locations', items: [{ latitude: 1, longitude: 2 }] },
  paper: { op: 'paper', patch: { size: 'a4', barcode: 'qr', design: 'ledger', punch: null } },
  'paper-slot': { op: 'paper-slot', slot: 'venue', edit: { hide: true } },
  'paper-back': { op: 'paper-back', blocks: [{ text: 'No refunds.' }] },
  'paper-block-add': {
    op: 'paper-block-add',
    region: 'info',
    block: { kind: 'note', text: 'Doors at 7.' },
    index: 0,
  },
  'paper-block-remove': { op: 'paper-block-remove', id: 'note-1' },
  'paper-block-nudge': { op: 'paper-block-nudge', id: 'note-1', delta: -1 },
  'paper-block-set': { op: 'paper-block-set', id: 'note-1', patch: { keep: true, title: null } },
  'paper-block-move': { op: 'paper-block-move', id: 'note-1', region: 'info', index: 0 },
  'paper-block-duplicate': { op: 'paper-block-duplicate', id: 'note-1' },
  'paper-region-reset': { op: 'paper-region-reset', region: 'info', to: 'baseline' },
  image: { op: 'image', slot: 'icon', asset },
  brand: { op: 'brand', part: 'logo', own: true },
  'stamps-add': { op: 'stamps-add', art: { filled: asset } },
  'stamps-goal': { op: 'stamps-goal', goal: 10 },
  'stamps-set': { op: 'stamps-set', patch: { tilt: true } },
  'stamps-art': { op: 'stamps-art', slot: 'empty', asset: null },
  'stamps-input': { op: 'stamps-input', input: 'count' },
  'counter-add': { op: 'counter-add', label: 'Visits' },
  'counter-set': { op: 'counter-set', id: 'visits', patch: { size: 5 } },
  'counter-remove': { op: 'counter-remove', id: 'visits' },
  'counter-scan': { op: 'counter-scan', id: 'visits', kind: 'use', on: true },
  'scan-display': { op: 'scan-display', display: { v: 1, header: { title: 'Welcome' } } },
  'scan-enable': { op: 'scan-enable' },
  'scan-action-add': { op: 'scan-action-add', kind: 'add' },
  'scan-action-set': { op: 'scan-action-set', id: 'a', patch: { label: 'Go', notify: null } },
  'scan-action-kind': { op: 'scan-action-kind', id: 'a', kind: 'take' },
  'scan-action-remove': { op: 'scan-action-remove', id: 'a' },
  'scan-action-move': { op: 'scan-action-move', id: 'a', to: 0 },
  'scan-window': { op: 'scan-window', patch: { earlyMinutes: 5, until: null } },
  'scan-flags': { op: 'scan-flags', flags: [{ input: 'banned', label: 'Banned', stop: true }] },
  'access-enable': { op: 'access-enable' },
  'access-disable': { op: 'access-disable' },
  'access-plan-add': { op: 'access-plan-add' },
  'access-plan-set': { op: 'access-plan-set', id: 'p', patch: { visits: null } },
  'access-plan-kind': { op: 'access-plan-kind', id: 'p', kind: 'guest' },
  'access-plan-remove': { op: 'access-plan-remove', id: 'p' },
  'access-plan-move': { op: 'access-plan-move', id: 'p', to: 0 },
  'access-rules': { op: 'access-rules', rules: { visitGapMinutes: 5 } },
  'access-suspend': { op: 'access-suspend', suspend: { input: 'status', equals: ['x'] } },
  'wallets-role': { op: 'wallets-role', role: 'title', source: { field: 'a' } },
  'wallets-roles': { op: 'wallets-roles', sources: { title: false } },
  'wallets-type': { op: 'wallets-type', target: 'google', type: 'loyalty' },
  'wallets-class-key': { op: 'wallets-class-key', expr: null },
  'wallets-subtype': { op: 'wallets-subtype', subType: null },
  'wallets-omit': { op: 'wallets-omit', target: 'samsung', entry: 'a', on: true },
  'wallets-required': { op: 'wallets-required', id: 'a', on: true },
  'wallets-image': { op: 'wallets-image', target: 'google', slot: 'logo', asset },
};

type Eq<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
/** Ops whose JSON form differs on purpose: JSON has no `undefined` (access-rules, access-suspend)
 * and the window patch is narrower than `WindowPatch` (scan-window). */
type JsonShaped = 'access-rules' | 'access-suspend' | 'scan-window';
/** Every other op schema infers exactly its `Op` variant; a drifted field type fails to compile. */
type SchemaMatchesOp = {
  [K in Exclude<Op['op'], JsonShaped>]: Eq<z.infer<(typeof OP_SCHEMAS)[K]>, Extract<Op, { op: K }>>;
};
const _schemaMatchesOp: { [K in Exclude<Op['op'], JsonShaped>]: true } = {} as SchemaMatchesOp;
void _schemaMatchesOp;

const names = Object.keys(EXAMPLES);

describe('designer ops schemas', () => {
  it('has one schema per Op variant and no others', () => {
    expect(Object.keys(OP_SCHEMAS).sort()).toEqual([...names].sort());
    type Extra = Exclude<keyof typeof OP_SCHEMAS, Op['op']>;
    const none: Extra[] = [];
    expect(none).toEqual([]);
  });

  it.each(names)('%s: accepts its example in both forms and rejects an extra key', (name) => {
    const op = EXAMPLES[name as Op['op']];
    expect(OpSchema.safeParse(op).success).toBe(true);
    expect(GroupedOpSchema.safeParse(op).success).toBe(true);
    expect(OpSchema.safeParse({ ...op, extra: 1 }).success).toBe(false);
    expect(GroupedOpSchema.safeParse({ ...op, extra: 1 }).success).toBe(false);
  });

  it('rejects an unknown op and a wrong payload type', () => {
    expect(OpSchema.safeParse({ op: 'nope' }).success).toBe(false);
    expect(OpSchema.safeParse({ op: 'poster', on: 'yes' }).success).toBe(false);
  });

  it('covers every op in exactly one area', () => {
    const all = Object.values(OP_AREAS).flatMap((g) => Object.keys(g));
    expect([...all].sort()).toEqual([...names].sort());
  });

  it('keeps the full schema stable (hash only; the model sees AssistantOpSchema)', () => {
    const json = JSON.stringify(z.toJSONSchema(OpSchema));
    expect(createHash('sha256').update(json).digest('hex').slice(0, 16)).toBe('edd79b91ef46620f');
  });

  it('stays pure: no web imports, DOM or window', () => {
    const dir = __dirname;
    for (const file of readdirSync(dir).filter(
      (f) => f.endsWith('.ts') && !f.endsWith('.test.ts'),
    )) {
      const text = readFileSync(join(dir, file), 'utf8');
      expect(text, file).not.toMatch(/@\/web\/|from 'react|[\s(]window\.[a-z]|\bdocument\./);
    }
  });
});
