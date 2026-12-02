/**
 * Privacy: a door credential or a capability URL placed in any slot never reaches the scene (01 4.2).
 * The slot is blanked and reported; the rest of the face still draws.
 */
import { describe, expect, it } from 'vitest';
import type { PaperSize } from '../template/paper-sizes.ts';
import { normalise } from './guard.ts';
import { layoutFaces, layoutScene } from './layout.ts';
import { CAP_URL, CODE, EVERY, inputFor, LOOKUP, SCAN, SERIAL } from './layout-fixtures.ts';
import type { LayoutInput } from './layout-types.ts';

const base = inputFor(EVERY, 'cr80');
const roles = base.content.roles;

type Case = [
  slot: string,
  size: PaperSize,
  faces: 'both' | 'front',
  over: (secret: string) => Partial<LayoutInput<string>>,
];

const CASES: Case[] = [
  [
    'title',
    'cr80',
    'both',
    (s) => ({ content: { ...base.content, roles: { ...roles, title: `Gate ${s}` } } }),
  ],
  [
    'details',
    'cr80',
    'both',
    (s) => ({ content: { ...base.content, roles: { ...roles, bring: [`Ref ${s}`] } } }),
  ],
  // The list's label, overridden by the org's copy.
  ['details', 'half', 'both', (s) => ({ labels: { 'at-print': `Ref ${s}` } })],
  // A field binding.
  [
    'section',
    'half',
    'both',
    (s) => ({ content: { ...base.content, fields: { section: `Gate ${s}` } } }),
  ],
  [
    'typed',
    'cr80',
    'front',
    (s) => ({
      code: { ...base.code, value: s },
      credentials: { ...base.credentials, printCode: s },
    }),
  ],
  [
    'code',
    'cr80',
    'both',
    (s) => ({
      code: { ...base.code, value: s },
      credentials: { ...base.credentials, printCode: s },
    }),
  ],
  // Rotated text.
  [
    'side',
    'cr80',
    'both',
    (s) => ({ content: { ...base.content, roles: { ...roles, venue: `Pier ${s}` } } }),
  ],
  // A member of the back's stack.
  [
    'terms',
    'cr80',
    'both',
    (s) => ({ content: { ...base.content, roles: { ...roles, terms: `Show ${s} at the door` } } }),
  ],
  ['credit', 'cr80', 'both', (s) => ({ credit: `Made by ${s}` })],
  ['meta', 'half', 'both', (s) => ({ labels: { reprint: s } })],
  [
    'logo',
    'cr80',
    'both',
    (s) => ({ images: { photo: 'photo' }, content: { ...base.content, brand: s } }),
  ],
  ['photo', 'cr80', 'both', (s) => ({ images: { ...base.images, photo: s } })],
  ['art', 'cr80', 'both', (s) => ({ images: { ...base.images, art: { 'print-front': s } } })],
];

const SECRETS: [string, string][] = [
  ['lookup value', LOOKUP],
  ['capability URL', CAP_URL],
  ['scan code', SCAN],
  ['serial', SERIAL],
];

/** Fullwidth forms of printable ASCII. */
const wide = (s: string) =>
  s.replace(/[!-~]/g, (c) => String.fromCodePoint((c.codePointAt(0) ?? 0) + 0xfee0));

/** The secret as a holder or admin might type it; the door ignores case, spaces and hyphens. */
const FORMS: [string, (s: string) => string][] = [
  ['as given', (s) => s],
  ['in lower case', (s) => s.toLowerCase()],
  ['spaced', (s) => [...s].join(' ')],
  ['in fullwidth forms', wide],
  ['with zero-width spaces', (s) => [...s].join('\u200B')],
];

describe.each(
  SECRETS.flatMap(([name, secret]) => FORMS.map(([form, f]) => [name, form, f(secret)] as const)),
)('a %s %s', (_, __, secret) => {
  it.each(CASES)('in %s is refused and blanked', (slot, size, faces, over) => {
    const input = inputFor(EVERY, size, { faces, ...over(secret) });
    const scene = layoutScene(input);
    expect(normalise(JSON.stringify(scene))).not.toContain(normalise(secret));
    expect(scene.blanked).toContain(slot);
    const drawn = layoutFaces(input).faces.flatMap((f) => f.slots.map((s) => s.placed.slot.id));
    expect(drawn).not.toContain(slot);
    expect(drawn.filter((id) => id !== slot).length).toBeGreaterThan(1);
  });
});

describe('the guard lets through', () => {
  it('the print code in the code and the typed code, and nowhere else', () => {
    const solo = layoutScene(inputFor(EVERY, 'cr80', { faces: 'front' }));
    expect(solo.blanked).toBeUndefined();
    expect(JSON.stringify(solo)).toContain('H6K3 4V5J W3T8 34MM');
    const leaked = layoutScene(
      inputFor(EVERY, 'cr80', {
        content: { ...base.content, roles: { ...roles, title: `Code ${CODE}` } },
      }),
    );
    // The back's heading binds the title too.
    expect(leaked.blanked).toEqual(['title', 'heading']);
  });

  it('one refused line, keeping the others', () => {
    const scene = layoutScene(
      inputFor(EVERY, 'cr80', {
        content: { ...base.content, roles: { ...roles, bring: ['Door 3', LOOKUP, 'Seat 12'] } },
      }),
    );
    const json = JSON.stringify(scene);
    expect(json).toContain('Door 3');
    expect(json).toContain('Seat 12');
    expect(normalise(json)).not.toContain(normalise(LOOKUP));
  });
});
