import { describe, expect, it } from 'vitest';
import { weakensSecurity } from './sign-in-settings.ts';

describe('weakensSecurity', () => {
  it('names the settings that give up data, the PIN-only door or log bodies', () => {
    expect(weakensSecurity({ 'retention.auditDays': 400 })).toBe(true);
    expect(weakensSecurity({ 'scan.pinOnly': false })).toBe(true);
    expect(weakensSecurity({ 'requestLog.bodies': true })).toBe(true);
    expect(weakensSecurity({ 'support.email': 'a@example.test' })).toBe(true);
    expect(weakensSecurity({ 'privacy.email': 'a@example.test' })).toBe(true);
  });
  it('leaves strengthening and unrelated saves alone', () => {
    expect(weakensSecurity({ 'scan.pinOnly': true, 'requestLog.bodies': false })).toBe(false);
    expect(weakensSecurity({ 'email.senderName': 'X' })).toBe(false);
    expect(weakensSecurity(null)).toBe(false);
  });
});
