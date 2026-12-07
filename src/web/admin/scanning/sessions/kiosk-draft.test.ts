import { describe, expect, it } from 'vitest';
import { defaultNfcReaderSettings } from '@/shared/contracts/nfc-reader.ts';
import type { KioskPreset } from '@/shared/contracts/scan-kiosk-admin.ts';
import { CreateScanningDeviceSchema } from '@/shared/contracts/scanning-sessions.ts';
import {
  applyPreset,
  defaultKioskName,
  emptyKioskDraft,
  KIOSK_NAME_MAX,
  kioskErrors,
  kioskSettings,
  nonEmpty,
} from './kiosk-draft.ts';

const preset: KioskPreset = {
  id: 'gym_front_door',
  label: 'Gym front door',
  settings: {
    entries: { pass: true, findMe: true, code: false, walkIn: true, leaving: false },
    findMeKinds: ['member'],
    direction: 'both',
    hours: null,
    staffedHours: null,
    idle: { warnS: 20, resetS: 45 },
    sound: false,
    help: { unstaffedText: 'Ask at the desk.' },
    walkIn: {
      fields: [
        { key: 'firstName', required: true },
        { key: 'phone', required: false },
      ],
      emailHost: false,
      handoff: 'qr',
    },
    kioskExitRole: 'manager',
    kioskOverrideRole: 'desk',
    network: { cidrs: [] },
    signatureRetentionDays: null,
    nfcReader: defaultNfcReaderSettings('kiosk'),
  } as KioskPreset['settings'],
};

describe('applyPreset', () => {
  it('fills the form and keeps the typed name', () => {
    const d = applyPreset(emptyKioskDraft('Front'), 'gym_front_door', preset, true);
    expect(d).toMatchObject({
      name: 'Front',
      direction: 'both',
      handoff: 'qr',
      exitRole: 'manager',
      overrideRole: 'desk',
      findMeKinds: ['member'],
    });
    expect(d.fields).toMatchObject({ firstName: 'required', phone: 'optional', email: 'off' });
  });
  it('drops walk-in on a plan without it', () => {
    expect(applyPreset(emptyKioskDraft('A'), 'gym_front_door', preset, false).entries.walkIn).toBe(
      false,
    );
  });
});

describe('kioskSettings', () => {
  it('sends the session hours as null and walk-in only when on', () => {
    const d = { ...emptyKioskDraft('A'), preset: 'custom' as const };
    expect(kioskSettings(d)).toMatchObject({
      hours: null,
      staffedHours: null,
      walkIn: null,
      presetId: null,
      idle: { warnS: 20, resetS: 45 },
      sound: false,
    });
  });
  it('lists the fields that are on, with the pass and agreements', () => {
    const d = applyPreset(emptyKioskDraft('A'), 'gym_front_door', preset, true);
    const out = kioskSettings({ ...d, templateId: 't1', agreementIds: ['a1'] });
    expect(out.walkIn).toEqual({
      templateId: 't1',
      fields: [
        { key: 'firstName', required: true },
        { key: 'phone', required: false },
      ],
      agreementIds: ['a1'],
      emailHost: false,
      handoff: 'qr',
    });
    expect(out.presetId).toBe('gym_front_door');
  });
});

describe('kioskErrors', () => {
  it('holds the first step until a preset is chosen and loaded', () => {
    expect(kioskErrors(emptyKioskDraft('A'), true).preset).toEqual({ wait: 'Choose a preset.' });
    expect(kioskErrors({ ...emptyKioskDraft('A'), preset: 'custom' }, true).preset).toBeUndefined();
  });
  it('asks for a name, a walk-in pass and two fields', () => {
    const d = { ...emptyKioskDraft(' '), entries: { ...emptyKioskDraft().entries, walkIn: true } };
    const e = nonEmpty(kioskErrors(d, true));
    expect(e.door).toEqual({ name: 'Name the kiosk.' });
    expect(e.walkin).toEqual({ templateId: 'Choose a pass.' });
    expect(nonEmpty(kioskErrors({ ...d, name: 'A', templateId: 't' }, true)).door).toBeUndefined();
  });
});

describe('kiosk name', () => {
  it('takes the limit from the server schema', () => {
    const body = { name: 'x'.repeat(KIOSK_NAME_MAX + 1) };
    expect(CreateScanningDeviceSchema.safeParse(body).success).toBe(false);
    expect(
      CreateScanningDeviceSchema.safeParse({ ...body, name: 'x'.repeat(KIOSK_NAME_MAX) }).success,
    ).toBe(true);
  });

  it('keeps the kiosk suffix and fits for a long session name', () => {
    const name = defaultKioskName('Spring membership drive at the harbour pavilion', []);
    expect(name.length).toBeLessThanOrEqual(KIOSK_NAME_MAX);
    expect(name.endsWith(' kiosk')).toBe(true);
    expect(CreateScanningDeviceSchema.safeParse({ name }).success).toBe(true);
  });

  it('refuses a typed name over the limit on the Door step', () => {
    const d = emptyKioskDraft('x'.repeat(KIOSK_NAME_MAX + 1));
    expect(kioskErrors(d, true).door).toHaveProperty('name');
    expect(kioskErrors(emptyKioskDraft('Front'), true).door).not.toHaveProperty('name');
  });
});
