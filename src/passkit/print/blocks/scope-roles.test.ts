import { describe, expect, it } from 'vitest';
import { blockTexts } from './kinds.ts';
import { BLOCK_KINDS, Block } from './schema.ts';
import { printScope, textProblem } from './scope.ts';
import { PATH_ROLES, roleOfPath, textRolesIn } from './scope-roles.ts';

const T = '{{now}}';
/** One block per v1 kind with a refused reference in every text it carries. */
const WITH_BAD: Record<string, object> = {
  heading: { text: T },
  note: { title: T, text: T },
  field: { label: T, text: T },
  divider: {},
  spacer: {},
  list: { title: T, lines: [T] },
  chips: { items: [T] },
  columns: {
    title: T,
    pairs: [
      { label: T, text: T },
      { label: 'b', text: T },
    ],
  },
  terms: { text: T },
  logo: {},
  image: { slot: 'print-image-1' },
  code: { link: 'org-site' },
};

describe('allow-list reaches every kind', () => {
  it('covers each v1 kind', () => {
    expect(Object.keys(WITH_BAD).sort()).toEqual([...BLOCK_KINDS].sort());
  });
  for (const kind of BLOCK_KINDS) {
    it(`${kind}: every carried text is checked`, () => {
      const b = Block.parse({ id: 'b', kind, ...WITH_BAD[kind] });
      for (const { text } of blockTexts(b)) expect(textProblem(text)).not.toBeNull();
    });
  }
});

describe('role mapping', () => {
  it('maps each path to the role the pass supplies', () => {
    expect(roleOfPath('holder', ['name'])).toBe('holder');
    expect(roleOfPath('event', ['start'])).toBe('start');
    expect(roleOfPath('pass', ['validUntil'])).toBe('validUntil');
    expect(roleOfPath('event', ['nope'])).toBeUndefined();
    expect(roleOfPath('event', ['constructor'])).toBeUndefined();
    expect(roleOfPath('holder', [])).toBeUndefined();
  });
  it('has a path for every key the scope supplies, and no other', () => {
    const scope = printScope({ roles: {}, brand: 'B' });
    const keys = ['holder', 'event', 'pass']
      .flatMap((root) => {
        const sample = printScope({
          roles: Object.fromEntries(Object.values(PATH_ROLES).map((r) => [r, 'x'])),
          brand: 'B',
        });
        return Object.keys(sample[root] as object).map((k) => `${root}.${k}`);
      })
      .sort();
    expect(keys).toEqual(Object.keys(PATH_ROLES).sort());
    expect(scope).toBeDefined();
  });
  it('refuses a path no role supplies, at save', () => {
    expect(textProblem('{{holder.email}}')).toBe('holder.email is not available on paper.');
    expect(textProblem('{{event.kicker}}')).not.toBeNull();
    expect(textProblem('{{print.kicker}}')).not.toBeNull();
    expect(textProblem('{{access.level}}')).not.toBeNull();
    expect(textProblem('{{name}}')).not.toBeNull();
    expect(textProblem('{{holder.name}} {{event.start|date}} {{fields.x}}')).toBeNull();
  });
  it('lists the roles the texts read', () => {
    const b = Block.parse({
      id: 'n',
      kind: 'note',
      text: '{{holder.name}} {{event.start|date}} {{fields.x}}',
    });
    expect(textRolesIn([[b]]).sort()).toEqual(['holder', 'start']);
  });
});
