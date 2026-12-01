import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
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
  it('classifies every link-bearing key of the schema types', () => {
    const dir = new URL('../schema/', import.meta.url);
    const named = new Set<string>();
    for (const file of ['pass-types.ts', 'semantic-types.ts']) {
      const src = readFileSync(fileURLToPath(new URL(file, dir)), 'utf8');
      for (const m of src.matchAll(
        /['"]?([A-Za-z]*(?:URL|Url|Website|Email|Phone)[A-Za-z]*)['"]?\??:/g,
      ))
        named.add(m[1] as string);
      for (const m of src.matchAll(/'([A-Za-z]*(?:URL|Website|Email|PhoneNumber))'/g))
        named.add(m[1] as string);
    }
    // Not tappable targets: a name's phonetic spelling, the remote image container and its own url.
    const other = new Set(['phoneticRepresentation', 'URL', 'URLs', 'url']);
    const unclassified = [...named].filter((k) => !LINK_KEYS.has(k) && !other.has(k));
    expect(unclassified).toEqual([]);
  });
});
