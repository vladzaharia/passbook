import { describe, expect, it } from 'vitest';
import { actionableValues, canonicalTargets, slotTargets } from './actionable.ts';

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
  it('keeps a lookalike suffix apart from the literal host', () => {
    expect(
      actionableValues({ directionsInformationURL: 'https://acme.example.evil.com/m' }),
    ).not.toEqual(actionableValues({ directionsInformationURL: 'https://acme.example/m' }));
  });
});
