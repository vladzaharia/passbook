import { describe, expect, it } from 'vitest';
import {
  ADMIN_INPUT,
  BASELINE_INPUT,
  CREATION_INPUT,
  derivedSettings,
} from '../../../shared/scan-derive.ts';
import { ADMIN_SETTINGS, LOCKED_SETTINGS } from './actor.ts';
import { DEFAULT_SETTINGS } from './dto-console.ts';
import { CREATION_SETTINGS } from './scanning-session-insert.ts';

describe('derive table against the constants', () => {
  it('reproduces the existing constants', () => {
    expect(derivedSettings(BASELINE_INPUT)).toStrictEqual(DEFAULT_SETTINGS);
    expect(derivedSettings(CREATION_INPUT)).toStrictEqual(CREATION_SETTINGS);
    expect(derivedSettings(ADMIN_INPUT)).toStrictEqual(ADMIN_SETTINGS);
  });

  it('keeps LOCKED_SETTINGS stricter than any derived posture', () => {
    expect(LOCKED_SETTINGS.lookup).toBe(false);
    expect(LOCKED_SETTINGS.letInAgain).toBe('manager');
    expect(derivedSettings(BASELINE_INPUT).letInAgain).toBe('anyone');
  });
});
