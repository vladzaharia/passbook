import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { SEMANTIC_KINDS } from '../schema/semantic-types.ts';
import { actionableValues, canonicalTargets, LINK_KEYS, slotTargets } from './actionable.ts';

describe('canonicalTargets', () => {
  it('lowercases scheme and host, keeps the path, drops a trailing slash', () => {
    expect(canonicalTargets('See HTTPS://Acme.Example/Menu/ now.')).toEqual([
      'https://acme.example/Menu',
    ]);
    expect(canonicalTargets('https://acme.example/')).toEqual(['https://acme.example']);
  });
  it('finds emails, phones and bare www hosts', () => {
    expect(
      canonicalTargets('Mail Me@Acme.example or call +1 (555) 010-0199, www.acme.example.'),
    ).toEqual(['mailto:me@acme.example', 'https://www.acme.example', 'tel:+15550100199'].sort());
  });
  it('ignores short digit runs and plain words', () => {
    expect(canonicalTargets('Seat 12, row 4. Open 9-5.')).toEqual([]);
  });
  it('tells a lookalike host apart', () => {
    expect(canonicalTargets('https://acme.example.evil.test/a')).not.toEqual(
      canonicalTargets('https://acme.example/a'),
    );
  });
});

describe('actionableValues', () => {
  const pass = {
    generic: {
      primaryFields: [{ key: 'a', value: 'https://acme.example/in/' }],
      backFields: [
        { key: 'b', value: 'x', attributedValue: '<a href="https://x.test/p">p</a> hi@x.test' },
        { key: 'c', value: 'Plain text' },
      ],
    },
    barcodes: [
      { message: 'https://acme.example/scan/9', format: 'PKBarcodeFormatQR' },
      { message: 'ABC123', format: 'PKBarcodeFormatQR' },
    ],
    featuredActions: [
      { identifier: 'p', type: 'membershipBenefits', url: 'https://acme.example/b' },
    ],
  };
  it('lists every tappable target once, sorted', () => {
    expect(actionableValues(pass)).toEqual([
      'https://acme.example/b',
      'https://acme.example/in',
      'https://acme.example/scan/9',
      'https://x.test/p',
      'mailto:hi@x.test',
    ]);
  });
  it('is empty for a pass with none', () => {
    expect(actionableValues({ generic: { backFields: [{ key: 'k', value: 'Hello' }] } })).toEqual(
      [],
    );
  });
});

/** A name that reads like a link; every such property is marked `@tappable` or listed in NOT_LINK. */
const LINK_NAME = /[Uu][Rr][Ll]|[Ee]mail|[Pp]hone|[Ww]ebsite|[Ll]ink|[Hh]ref|^uri|[a-z]Uri|URI/;
const NOT_LINK = new Set([
  'phoneticRepresentation', // a name's spelling
  'URLs', // the container of remote image or event URLs; its members are marked
]);
/** Gated by name but declared as a semantic tag, not a typed property. */
const SEMANTIC_ONLY = new Set(['venuePhoneNumber']);

describe('URL-like keys', () => {
  it('counts a top-level URL key as an action slot', () => {
    expect(actionableValues({ directionsInformationURL: 'https://Acme.example/map/' })).toEqual([
      'https://acme.example/map',
    ]);
    expect(
      slotTargets({ generic: { appLaunchURL: 'acme.example/open' } }).map((s) => s.slot),
    ).toEqual(['action']);
  });
  it.each([...LINK_KEYS])('walks %s at the top level and under URLs', (key) => {
    const value = /Email$/.test(key)
      ? 'a@evil.example'
      : /PhoneNumber$/.test(key)
        ? '+15550100199'
        : 'https://evil.example/x';
    for (const pass of [
      { [key]: value },
      { upcomingPassInformation: [{ URLs: { [key]: value } }] },
    ])
      expect(slotTargets(pass).map((s) => s.slot)).toEqual(['action']);
  });
  it('gates sharing.url like any other link, whatever the binding', () => {
    expect(
      slotTargets({ sharing: { method: 'PKPassSharingMethodURL', url: 'https://evil.example/s' } }),
    ).toEqual([{ target: 'https://evil.example/s', slot: 'action' }]);
    expect(
      slotTargets({ sharing: { url: 'https://evil.example@brand.example' } })[0]?.target,
    ).toMatch(/^unsafe:/);
  });
  it('classifies every link-type property of the schema, by mark and by name', () => {
    const marked = new Set<string>();
    const unmarkedByName: string[] = [];
    const dir = join(import.meta.dirname, '../schema');
    const files = readdirSync(dir).filter((f) => f.endsWith('.ts') && !f.includes('.test.'));
    for (const file of files) {
      const src = ts.createSourceFile(
        file,
        readFileSync(join(dir, file), 'utf8'),
        ts.ScriptTarget.Latest,
        true,
      );
      const visit = (n: ts.Node) => {
        if (ts.isPropertySignature(n) && (ts.isIdentifier(n.name) || ts.isStringLiteral(n.name))) {
          const name = n.name.text;
          if (ts.getJSDocTags(n).some((t) => t.tagName.text === 'tappable')) marked.add(name);
          else if (LINK_NAME.test(name) && !NOT_LINK.has(name))
            unmarkedByName.push(`${file}:${name}`);
        }
        ts.forEachChild(n, visit);
      };
      visit(src);
    }
    // `url` is read by its parent (featured action, sharing) in `walk`; every other mark is a LINK_KEY.
    expect([...marked].filter((k) => k !== 'url' && !LINK_KEYS.has(k))).toEqual([]);
    expect([...LINK_KEYS].filter((k) => !marked.has(k) && !SEMANTIC_ONLY.has(k))).toEqual([]);
    expect(marked.has('url')).toBe(true);
    expect(unmarkedByName).toEqual([]);
  });
  it('classifies every semantic tag that reads like a link', () => {
    const unclassified = Object.keys(SEMANTIC_KINDS).filter(
      (k) => LINK_NAME.test(k) && !LINK_KEYS.has(k) && !NOT_LINK.has(k),
    );
    expect(unclassified).toEqual([]);
  });
});
