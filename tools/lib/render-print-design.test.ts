import { describe, expect, it } from 'vitest';
import { ROLES } from '../../src/passkit/print/roles.ts';
import {
  SAMPLE_FIELD_KEYS,
  SAMPLE_NOW,
  sampleContent,
} from '../../src/passkit/print/sample-content.ts';
import {
  combos,
  exitCode,
  formatTable,
  type PageReport,
  parseArgs,
  pastEdge,
  photoRef,
  reportRows,
} from './render-print-design.ts';

const AVAILABLE = [
  { size: 'cr80', face: 'front' as const },
  { size: 'cr80', face: 'back' as const },
  { size: 'cr80', face: 'solo' as const },
  { size: 'cr80p', face: 'front' as const },
];

describe('parseArgs', () => {
  it('takes defaults and the required flags', () => {
    expect(parseArgs(['--design', 'swiss', '--out', 'o'])).toEqual({
      design: 'swiss',
      size: 'all',
      faces: 'all',
      ink: 'both',
      content: 'both',
      out: 'o',
    });
  });
  it('rejects a missing design, an unknown flag, a bad value and a bad accent', () => {
    expect(() => parseArgs(['--out', 'o'])).toThrow(/required/);
    expect(() => parseArgs(['--design', 'a', '--out', 'o', '--x', '1'])).toThrow(/unknown flag/);
    expect(() => parseArgs(['--design', 'a', '--out', 'o', '--ink', 'red'])).toThrow(/--ink/);
    expect(() => parseArgs(['--design', 'a', '--out', 'o', '--accent', 'red'])).toThrow(/#rrggbb/);
  });
});

describe('photo', () => {
  it('takes a file and turns a picture into a data URI', () => {
    expect(parseArgs(['--design', 'a', '--out', 'o', '--photo', 'p.png']).photo).toBe('p.png');
    expect(photoRef('p.png', new Uint8Array([1, 2]))).toBe('data:image/png;base64,AQI=');
    expect(() => photoRef('p.gif', new Uint8Array())).toThrow(/png, jpg or svg/);
  });
});

describe('combos', () => {
  const base = { size: 'all', faces: 'all', ink: 'both', content: 'both' } as const;
  it('crosses size, face, content and ink, skipping faces a size lacks', () => {
    const list = combos(base, AVAILABLE);
    expect(list).toHaveLength(4 * 2 * 2);
    expect(list.map((c) => c.name)).toContain('cr80-solo-worst-mono');
    expect(list.some((c) => c.name.startsWith('cr80p-back'))).toBe(false);
  });
  it('draws solo from the front run and front and back from the both run', () => {
    const runs = Object.fromEntries(combos(base, AVAILABLE).map((c) => [c.face, c.run]));
    expect(runs).toEqual({ front: 'both', back: 'both', solo: 'front' });
  });
  it('renders the plain-title content only when asked for, and `both` leaves it out', () => {
    const plain = combos(
      { ...base, size: 'cr80', faces: 'both', ink: 'colour', content: 'plain' },
      AVAILABLE,
    );
    expect(plain.map((c) => c.name)).toEqual(['cr80-front-plain-colour', 'cr80-back-plain-colour']);
    expect(combos(base, AVAILABLE).some((c) => c.content === 'plain')).toBe(false);
  });
  it('limits by size, faces, ink and content, and suffixes an accent', () => {
    const list = combos(
      { size: 'cr80', faces: 'both', ink: 'colour', content: 'sample', accent: '#14213d' },
      AVAILABLE,
    );
    expect(list.map((c) => c.name)).toEqual([
      'cr80-front-sample-colour-14213d',
      'cr80-back-sample-colour-14213d',
    ]);
    expect(() => combos({ ...base, size: 'a4' }, AVAILABLE)).toThrow(/no size/);
  });
  it('parses --holder and --type and suffixes the file names with them', () => {
    const args = parseArgs(['--design', 'a', '--out', 'o', '--holder', 'Li Wu', '--type', 'VIP']);
    expect(args.holder).toBe('Li Wu');
    expect(args.type).toBe('VIP');
    const list = combos(
      { ...args, size: 'cr80', faces: 'front', ink: 'colour', content: 'sample' },
      AVAILABLE,
    );
    expect(list.map((c) => c.name)).toEqual(['cr80-front-sample-colour-li-wu-vip']);
  });
});

describe('report', () => {
  const ok: PageReport = {
    name: 'a',
    decoded: 'X',
    hasCode: true,
    ground: 'well',
    declared: 'well',
    dots: 13,
    quiet: 4,
    dropped: 1,
    moved: 2,
    clipped: [],
  };
  it('has one row per page, FAIL for an undecoded code and - for no code', () => {
    const rows = reportRows([
      ok,
      { ...ok, name: 'b', decoded: null },
      { ...ok, name: 'c', hasCode: false },
    ]);
    expect(rows[1]).toEqual(['a', 'X', 'well', '13', '4', '1', '2', '-', '-', '-']);
    expect(reportRows([{ ...ok, changes: ['-zone', '>host'] }])[1]?.[8]).toBe('-zone >host');
    expect(rows[2]?.[1]).toBe('FAIL');
    expect(rows[3]?.[1]).toBe('-');
    expect(formatTable(rows).split('\n')).toHaveLength(4);
  });
  it('lists omitted blocks apart from drops and moves, and they do not fail the run', () => {
    const row = reportRows([{ ...ok, omitted: ['room', 'map'] }])[1];
    expect(row?.[9]).toBe('room map');
    expect(row?.[8]).toBe('-');
    expect(exitCode([{ ...ok, omitted: ['room'] }])).toBe(0);
  });
  it('exits 1 on a decode failure or a clipped box only', () => {
    expect(exitCode([ok])).toBe(0);
    expect(exitCode([{ ...ok, decoded: null }])).toBe(1);
    expect(exitCode([{ ...ok, clipped: ['"x"'] }])).toBe(1);
    expect(exitCode([{ ...ok, hasCode: false, decoded: null, ground: null }])).toBe(0);
  });
  it('exits 1 when the drawn ground differs from the declared one', () => {
    expect(exitCode([{ ...ok, ground: 'plate' }])).toBe(1);
    expect(exitCode([{ ...ok, declared: 'plate', ground: 'well' }])).toBe(1);
    expect(exitCode([{ ...ok, declared: 'plate', ground: 'plate' }])).toBe(0);
    expect(exitCode([{ ...ok, declared: undefined, ground: 'plate' }])).toBe(0);
  });
});

describe('sampleContent', () => {
  const c = sampleContent();
  it('fills every text, time and list role, and the fields the baseline parts bind', () => {
    for (const [role, kind] of Object.entries(ROLES))
      if (kind === 'text' || kind === 'time' || kind === 'list')
        expect(c.roles[role], role).toBeTruthy();
    expect(Object.keys(c.fields ?? {})).toEqual([...SAMPLE_FIELD_KEYS]);
    expect(c.brand).toBeTruthy();
    expect(c.extras?.length).toBeGreaterThan(0);
  });
  it('dates are fixed and validity falls after the fixed sample date', () => {
    expect(sampleContent()).toEqual(c);
    const t = c.times ?? {};
    expect(t.validUntil).toBeGreaterThan(SAMPLE_NOW);
    expect(t.validFrom).toBeLessThanOrEqual(SAMPLE_NOW);
    expect(t.start).toBeGreaterThan(SAMPLE_NOW);
  });
});

describe('pastEdge', () => {
  const text = (x: number, baseline: number, width: number) => ({
    type: 'text',
    x,
    baseline,
    width,
    size: 3,
    runs: [{ text: 'ORG NAME' }],
  });
  const turned = (x: number, y: number, items: ReturnType<typeof text>[]) => ({
    type: 'group',
    x,
    y,
    rotate: 90,
    items,
  });

  it('keeps unrotated behaviour: a line wider than the page is clipped', () => {
    expect(pastEdge([text(2, 10, 40)], 54, 86)).toEqual([]);
    expect(pastEdge([text(2, 10, 60)], 54, 86)).toEqual(['"ORG NAME"']);
  });
  it('does not clip rotated text that fits', () => {
    // 60 mm long, turned 90 degrees down a 54 x 86 page: it runs along y, not x.
    expect(pastEdge([turned(8, 10, [text(0, 0, 60)])], 54, 86)).toEqual([]);
  });
  it('clips rotated text that overruns the face', () => {
    expect(pastEdge([turned(8, 10, [text(0, 0, 80)])], 54, 86)).toEqual(['"ORG NAME"']);
    expect(pastEdge([turned(-1, 10, [text(0, 0, 20)])], 54, 86)).toEqual(['"ORG NAME"']);
  });
});
