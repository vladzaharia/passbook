import { describe, expect, it } from 'vitest';
import type { AssetEntry, PassJson } from '../../../passkit/types.ts';
import { versionDiff } from './release-impact-diff.ts';

const pass = (over: Record<string, unknown> = {}): PassJson =>
  ({
    formatVersion: 1,
    passTypeIdentifier: 'pass.test',
    teamIdentifier: 'TEAM',
    serialNumber: 's',
    organizationName: 'Org',
    description: 'd',
    generic: {
      primaryFields: [{ key: 'name', label: 'Member', value: '{{name}}' }],
      backFields: [{ key: 'terms', value: 'Be kind' }],
    },
    backgroundColor: 'rgb(0, 0, 0)',
    barcodes: [{ format: 'PKBarcodeFormatQR', message: '{{id}}', messageEncoding: 'iso-8859-1' }],
    ...over,
  }) as unknown as PassJson;

const image = (name: string, sha1: string, width = 29): AssetEntry => ({
  name,
  slot: 'icon',
  scale: 1,
  size: 10,
  sha1,
  crc32: 0,
  width,
  height: width,
  source: { kind: 'inline' },
});

describe('versionDiff', () => {
  it('is empty for equal versions', () => {
    const v = { passJson: pass(), assets: [image('icon.png', 'a')] };
    expect(versionDiff(v, v).diff).toEqual({
      fields: [],
      images: [],
      barcode: [],
      colors: [],
      links: [],
      strings: [],
      other: [],
    });
  });

  it('reports field, image, barcode and colour changes with both sides', () => {
    const from = { passJson: pass(), assets: [image('icon.png', 'a'), image('logo.png', 'l')] };
    const to = {
      passJson: pass({
        generic: {
          primaryFields: [{ key: 'name', label: 'Member', value: '{{fullName}}' }],
          secondaryFields: [{ key: 'tier', label: 'Tier', value: 'Gold' }],
        },
        backgroundColor: 'rgb(255, 0, 0)',
        barcodes: [
          { format: 'PKBarcodeFormatQR', message: '{{serial}}', messageEncoding: 'iso-8859-1' },
        ],
      }),
      assets: [image('icon.png', 'b', 58), image('strip.png', 's')],
    };
    const { diff } = versionDiff(from, to);
    expect(diff.fields).toEqual([
      { label: 'Primary: Member', kind: 'changed', from: '{{name}}', to: '{{fullName}}' },
      { label: 'Secondary: Tier', kind: 'added', from: null, to: 'Gold' },
      { label: 'Back: terms', kind: 'removed', from: 'Be kind', to: null },
    ]);
    expect(diff.images).toEqual([
      { label: 'icon.png', kind: 'changed', from: '29×29', to: '58×58' },
      { label: 'strip.png', kind: 'added', from: null, to: '29×29' },
      { label: 'logo.png', kind: 'removed', from: '29×29', to: null },
    ]);
    expect(diff.barcode).toEqual([
      { label: 'Message', kind: 'changed', from: '{{id}}', to: '{{serial}}' },
    ]);
    expect(diff.colors).toEqual([
      { label: 'Background', kind: 'changed', from: 'rgb(0, 0, 0)', to: 'rgb(255, 0, 0)' },
    ]);
  });

  it('shows everything as added when there is no release yet', () => {
    const { diff } = versionDiff(null, { passJson: pass(), assets: [image('icon.png', 'a')] });
    expect(diff.fields.every((c) => c.kind === 'added')).toBe(true);
    expect(diff.images).toHaveLength(1);
    expect(diff.colors).toEqual([
      { label: 'Background', kind: 'added', from: null, to: 'rgb(0, 0, 0)' },
    ]);
  });

  it('keys fields by their key, reports label edits and ignores equal colours', () => {
    const from = {
      passJson: pass({
        generic: {
          primaryFields: [
            { key: 'a', label: 'Same', value: '1' },
            { key: 'b', label: 'Same', value: '2' },
          ],
        },
        backgroundColor: 'rgb(1,2,3)',
      }),
      assets: [],
    };
    const to = {
      passJson: pass({
        generic: {
          primaryFields: [
            { key: 'a', label: 'Same', value: '1' },
            { key: 'b', label: 'Renamed', value: '2' },
          ],
        },
        backgroundColor: '#010203',
      }),
      assets: [],
    };
    const { diff } = versionDiff(from, to);
    expect(diff.fields).toEqual([
      { label: 'Primary: Renamed (label)', kind: 'changed', from: 'Same', to: 'Renamed' },
    ]);
    expect(diff.colors).toEqual([]);
  });

  it('compares every barcode', () => {
    const code = (message: string) => ({
      format: 'PKBarcodeFormatQR',
      message,
      messageEncoding: 'iso-8859-1',
    });
    const { diff } = versionDiff(
      { passJson: pass({ barcodes: [code('a'), code('b')] }), assets: [] },
      { passJson: pass({ barcodes: [code('a'), code('c')] }), assets: [] },
    );
    expect(diff.barcode).toEqual([
      { label: 'Barcode 2: Message', kind: 'changed', from: 'b', to: 'c' },
    ]);
  });

  it('cuts a list at 500 and says how many more', () => {
    const fields = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ key: `k${i}`, value: 'v' }));
    const { diff, more } = versionDiff(
      { passJson: pass({ generic: { primaryFields: [] } }), assets: [] },
      { passJson: pass({ generic: { primaryFields: fields(510) } }), assets: [] },
    );
    expect(diff.fields).toHaveLength(500);
    expect(more.fields).toBe(10);
  });

  it('reports change messages and top-level text', () => {
    const f = (message: string) =>
      pass({
        logoText: message,
        generic: { primaryFields: [{ key: 'n', value: '1', changeMessage: message }] },
      });
    const { diff } = versionDiff(
      { passJson: f('Hi'), assets: [] },
      { passJson: f('Bye'), assets: [] },
    );
    expect(diff.fields.map((c) => [c.label, c.from, c.to])).toEqual([
      ['Primary: n (change message)', 'Hi', 'Bye'],
      ['Pass: logoText', 'Hi', 'Bye'],
    ]);
  });

  it('reports localized strings as was and now', () => {
    const file = { 'en/pass.strings': { sha1: 'a', entries: { a: 'one', b: 'x' } } };
    const next = { 'en/pass.strings': { sha1: 'b', entries: { a: 'two', c: 'y' } } };
    const { diff } = versionDiff(
      { passJson: pass(), assets: [], strings: file },
      { passJson: pass(), assets: [], strings: next },
    );
    expect(diff.strings.map((c) => [c.label, c.kind, c.from, c.to])).toEqual([
      ['en/pass.strings: a', 'changed', 'one', 'two'],
      ['en/pass.strings: c', 'added', null, 'y'],
      ['en/pass.strings: b', 'removed', 'x', null],
    ]);
  });

  it('counts the rows cut from every list', () => {
    const fields = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ key: `k${i}`, value: 'v' }));
    const urls = Array.from({ length: 503 }, (_, i) => `https://e${i}.example`).join(' ');
    const { diff, more } = versionDiff(
      { passJson: pass({ generic: { backFields: [] } }), assets: [] },
      {
        passJson: pass({ generic: { backFields: [...fields(501), { key: 'u', value: urls }] } }),
        assets: [],
      },
    );
    expect(diff.links).toHaveLength(500);
    expect(more.links).toBe(3);
    expect(more.fields).toBe(2);
  });

  it('shows attributedValue text, not only its links', () => {
    const f = (text: string) =>
      pass({
        generic: {
          backFields: [
            { key: 'p', value: 'x', attributedValue: `<a href="https://a.example">${text}</a>` },
          ],
        },
      });
    const { diff } = versionDiff(
      { passJson: f('Pay here'), assets: [] },
      { passJson: f('Account locked, verify now'), assets: [] },
    );
    expect(diff.fields.map((c) => c.label)).toEqual(['Back: p (rich text)']);
  });

  it('lists every difference nothing else explains', () => {
    const w = (over: Record<string, unknown>) => ({ passJson: pass(over), assets: [] });
    const cases: [Record<string, unknown>, Record<string, unknown>, string][] = [
      [
        { upcomingPassInformation: [{ URLs: { guide: 'https://a.example' } }] },
        { upcomingPassInformation: [{ URLs: { guide: 'https://b.example' } }] },
        'pass.upcomingPassInformation[0].URLs.guide',
      ],
      [
        { semantics: { venuePhoneNumber: '1' } },
        { semantics: { venuePhoneNumber: '2' } },
        'pass.semantics.venuePhoneNumber',
      ],
      [
        { sharing: { url: 'https://a.example' } },
        { sharing: { url: 'https://b.example' } },
        'pass.sharing.url',
      ],
      [{ nfc: { message: 'a' } }, { nfc: { message: 'b' } }, 'pass.nfc.message'],
      [{ userInfo: { a: 1 } }, { userInfo: { a: 2 } }, 'pass.userInfo.a'],
      [
        { beacons: [{ proximityUUID: 'a' }] },
        { beacons: [{ proximityUUID: 'b' }] },
        'pass.beacons[0].proximityUUID',
      ],
    ];
    for (const [a, b, path] of cases)
      expect(versionDiff(w(a), w(b)).diff.other.map((c) => c.label)).toEqual([path]);
    const m = (config: unknown) => ({
      passJson: pass(),
      assets: [],
      manifest: { behaviors: [{ use: 'upcoming-events', version: 1, config }] },
    });
    expect(versionDiff(m({ u: 'a' }), m({ u: 'b' })).diff.other.map((c) => c.label)).toEqual([
      'template.behaviors[0].config.u',
    ]);
  });

  it('leaves out what the build sets and what has its own row', () => {
    const w = (over: Record<string, unknown>) => ({ passJson: pass(over), assets: [] });
    expect(
      versionDiff(
        w({ serialNumber: 'a', backgroundColor: 'rgb(1,2,3)' }),
        w({ serialNumber: 'b', backgroundColor: 'rgb(3,2,1)' }),
      ).diff.other,
    ).toEqual([]);
  });

  it('shows additionalInfoFields text and keeps styles apart', () => {
    const f = (v: string) => ({
      eventTicket: { additionalInfoFields: [{ key: 'k', value: v }] },
      posterGeneric: { backFields: [{ key: 'k', value: 'same' }] },
    });
    const r = versionDiff(
      { passJson: pass(f('a')), assets: [] },
      { passJson: pass(f('b')), assets: [] },
    );
    expect(r.diff.fields.map((c) => c.label)).toEqual(['Additional info: k']);
    const g = (style: string, v: string) => ({ [style]: { backFields: [{ key: 'k', value: v }] } });
    const s = versionDiff(
      { passJson: pass({ ...g('eventTicket', 'x'), ...g('posterGeneric', 'a') }), assets: [] },
      { passJson: pass({ ...g('eventTicket', 'x'), ...g('posterGeneric', 'b') }), assets: [] },
    );
    expect(s.diff.fields).toHaveLength(1);
  });

  it('shows previewOnlyAssets, binding when/remove and org, but not display grouping', () => {
    const m = (manifest: Record<string, unknown>) => ({ passJson: pass(), assets: [], manifest });
    const labels = (a: Record<string, unknown>, b: Record<string, unknown>) =>
      versionDiff(m(a), m(b)).diff.other.map((c) => c.label);
    expect(labels({ previewOnlyAssets: ['a.png'] }, { previewOnlyAssets: [] })).toContain(
      'template.previewOnlyAssets[0]',
    );
    expect(labels({ schema: { a: 1 } }, { schema: { a: 2 } })).toEqual(['template.schema.a']);
    expect(labels({ display: { group: 'a' } }, { display: { group: 'b' } })).toEqual([]);
    const b = (extra: Record<string, unknown>) => ({
      bindings: [{ to: { field: 'x' }, value: '{{a}}', ...extra }],
    });
    expect(versionDiff(m(b({})), m(b({ omitIfEmpty: true }))).diff.links).toHaveLength(1);
    expect(versionDiff(m(b({})), m(b({ when: 'a' }))).diff.links).toHaveLength(1);
  });
});
