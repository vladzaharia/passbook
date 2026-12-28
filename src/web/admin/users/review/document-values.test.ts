import { describe, expect, it } from 'vitest';
import { capturedDocument, type DocumentRead } from './document-read.ts';
import {
  draftFor,
  expiryError,
  expiryLabel,
  observedValues,
  reviewEvidence,
} from './document-values.ts';

const home = { line1: '1 FIRST', city: 'Victoria', region: 'BC', country: 'CA' };
const box = { line1: 'BOX 3', city: 'Burnaby', region: 'BC', country: 'CA' };
const card: DocumentRead = {
  kind: 'licence',
  familyName: 'Example',
  fullName: 'Alex Example',
  birthDate: '2000-02-29',
  address: home,
  issuingCountry: 'CAN',
  expiryYYMM: '3204',
  fields: [
    { code: 'DBB', label: 'Birth date', value: '2000-02-29' },
    { code: 'DAQ', label: 'Document number', value: 'TEST' },
  ],
};

describe('correction form projection', () => {
  it('never turns one address into two or interchanges separate residence and mailing slots', () => {
    const both = draftFor(['address', 'mailing_address'], card);
    expect(both).toMatchObject({ address: home, mailing: {} });
    const dual = { ...card, residenceOnly: true as const, mailingAddress: box };
    expect(draftFor(['address', 'mailing_address'], dual)).toMatchObject({
      address: home,
      mailing: box,
    });
    expect(draftFor(['mailing_address'], { ...card, residenceOnly: true }).mailing).toEqual({});
    expect(
      draftFor(['address'], { ...card, address: undefined, mailingAddress: box }).address,
    ).toEqual({});
    expect(draftFor(['mailing_address'], dual).mailing).toEqual(box);
    expect(draftFor(['mailing_address'], card).mailing).toEqual(home);
    expect(
      observedValues(['mailing_address'], draftFor(['address', 'mailing_address'], dual)),
    ).toEqual({ observedMailingAddress: box });
  });

  it('keeps a name-only observation out of requests requiring a birth date', () => {
    const partial = { ...card, birthDate: undefined };
    expect(capturedDocument(partial, undefined, true)).toBeNull();
    expect(capturedDocument(partial, undefined, false)?.fullName).toBe(card.fullName);
    const passport = { ...partial, kind: 'passport' };
    expect(capturedDocument(passport, '', false)?.fullName).toBe(card.fullName);
    expect(capturedDocument(passport, '2000-02-29', true)).toBeNull();
    expect(capturedDocument(card, '', false)).toBeNull();
  });

  it('discards unrelated details on a birth-date-only request', () => {
    const reduced = reviewEvidence(card, false);
    expect(reduced.birthDate).toBe('2000-02-29');
    expect(reduced.expiryYYMM).toBe('3204');
    expect(reduced.fields).toEqual([]);
    expect(reduced.address).toBeUndefined();
    expect(reduced.fullName).toBeUndefined();
    expect(JSON.stringify(reduced)).not.toContain('TEST');
    expect(reviewEvidence(card, true)).toEqual(card);
  });

  it('requires the printed full expiry and checks only its encoded digits', () => {
    const now = Date.parse('2028-02-28');
    expect(expiryLabel(card)).toBe('Card expiry');
    expect(expiryError('2032-04-30', card, now)).toBeUndefined();
    for (const bad of ['2032-04-31', '2032-05-01', '1932-04-01', '2132-04-01'])
      expect(expiryError(bad, card, now)).toBeTruthy();
    const passport: DocumentRead = {
      ...card,
      kind: 'passport',
      expiryYYMM: undefined,
      expiryYYMMDD: '320401',
    };
    expect(expiryLabel(passport)).toBe('Passport expiry');
    expect(expiryError('2032-04-01', passport, now)).toBeUndefined();
    for (const bad of ['2032-04-02', '2032-01-04', '2132-04-01'])
      expect(expiryError(bad, passport, now)).toBeTruthy();
    expect(expiryError('2032-04-01', passport, Date.parse('2032-04-01'))).toBeTruthy();
  });
});
