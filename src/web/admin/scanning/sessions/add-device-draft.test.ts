import { describe, expect, it } from 'vitest';
import {
  ADD_STEPS,
  addDeviceBody,
  addErrors,
  addSummaries,
  emptyAddDraft,
  staffFieldsBody,
  tileOf,
  withTile,
} from './add-device-draft.ts';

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
  it('takes the input, never the staff fields the server refuses on create', () => {
    const d = {
      ...emptyAddDraft('Mia'),
      ownership: 'personal' as const,
      personalStaffId: 's1',
      ceiling: 'door' as const,
      alerts: 'off' as const,
      coverage: ['z1'],
      input: 'camera' as const,
    };
    expect(addDeviceBody(d, 'Mia')).toEqual({
      name: 'Mia',
      deviceRole: 'scan',
      surface: 'phone',
      input: 'camera',
    });
  });
});

describe('staffFieldsBody', () => {
  it('is null for defaults and for a screen', () => {
    expect(staffFieldsBody(emptyAddDraft('x'))).toBeNull();
    expect(staffFieldsBody({ ...emptyAddDraft('x'), kind: 'screen' })).toBeNull();
  });
  it('carries owner, ceiling, alerts and coverage for the follow-up save', () => {
    const d = {
      ...emptyAddDraft('Mia'),
      ownership: 'personal' as const,
      personalStaffId: 's1',
      ceiling: 'door' as const,
      alerts: 'off' as const,
      coverage: ['z1'],
    };
    expect(staffFieldsBody(d)).toEqual({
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
  it('holds the kind step when the plan has no room', () => {
    expect(addErrors(emptyAddDraft('x'), true).kind).toBeDefined();
    expect(addErrors(emptyAddDraft('x')).kind).toBeUndefined();
  });
});

describe('tiles', () => {
  it('maps each tile to the draft and back', () => {
    for (const tile of ['phone', 'operator', 'customer', 'monitor'] as const) {
      expect(tileOf({ ...emptyAddDraft(), ...withTile(tile) })).toBe(tile);
    }
    expect(withTile('monitor')).toEqual({ kind: 'screen', screen: 'monitor' });
    expect(withTile('operator')).toEqual({ kind: 'staff', layout: 'operator' });
  });
  it('shows chosen values on the rail, and nothing staff-only for a screen', () => {
    const staff = addSummaries({ ...emptyAddDraft('Desk'), ...withTile('operator') });
    expect(staff).toMatchObject({
      kind: 'Console',
      device: 'Desk',
      signin: 'Shared',
      alerts: 'On',
    });
    const screen = addSummaries({ ...emptyAddDraft('Door'), ...withTile('customer') });
    expect(screen.signin).toBeUndefined();
    expect(screen.alerts).toBeUndefined();
  });
  it('ends on Check and pair', () => {
    expect(ADD_STEPS[ADD_STEPS.length - 1]?.heading).toBe('Check and pair');
  });
});
