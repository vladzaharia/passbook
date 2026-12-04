import { describe, expect, it } from 'vitest';
import { addDeviceBody, addErrors, emptyAddDraft } from './add-device-draft.ts';

describe('addDeviceBody', () => {
  it('sends only the name and role for a screen', () => {
    const d = { ...emptyAddDraft('Door'), kind: 'screen' as const, screen: 'monitor' as const };
    expect(addDeviceBody(d, 'Door')).toEqual({ name: 'Door', deviceRole: 'monitor' });
  });
  it('leaves defaults off a staff device', () => {
    expect(addDeviceBody(emptyAddDraft('Desk'), 'Desk')).toEqual({
      name: 'Desk',
      deviceRole: 'scan',
      surface: 'phone',
    });
  });
  it('carries owner, ceiling, alerts and coverage', () => {
    const d = {
      ...emptyAddDraft('Mia'),
      layout: 'phone' as const,
      ownership: 'personal' as const,
      personalStaffId: 's1',
      ceiling: 'door' as const,
      alerts: 'off' as const,
      coverage: ['z1'],
    };
    expect(addDeviceBody(d, 'Mia')).toEqual({
      name: 'Mia',
      deviceRole: 'scan',
      surface: 'phone',
      ownership: 'personal',
      personalStaffId: 's1',
      signInCeiling: 'door',
      alerts: 'off',
      coverage: ['z1'],
    });
  });
});

describe('addErrors', () => {
  it('needs a name, and a person for Personal', () => {
    const d = { ...emptyAddDraft(), ownership: 'personal' as const };
    expect(addErrors(d).device).toEqual({ name: 'Name the device.' });
    expect(addErrors(d).signin).toEqual({ personalStaffId: 'Choose a person.' });
    expect(addErrors({ ...emptyAddDraft('x'), kind: 'screen' }).signin).toBeUndefined();
  });
});
