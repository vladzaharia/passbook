import { describe, expect, it } from 'vitest';
import {
  KEY_COUNT_MISMATCH_COPY,
  KEY_ENDING_LABEL,
  KEY_HOLD_EXPIRED_COPY,
  KEY_HOLD_LABEL,
  KEY_HOLD_REFUSED_COPY,
  KEY_HOLD_UID_MISMATCH_COPY,
  keyDoneLabel,
  keyProgressLabel,
} from '../../../../shared/copy/tag-job-errors.ts';
import { COUNT_MISMATCH, INITIAL } from '../runner-types.ts';
import { at, failed, keyStates } from './key-scenarios.ts';
import { deviceCodeLabel, keyView, needsLift } from './key-view.ts';

const HOLDS = [
  'HOLD_UNVERIFIED',
  'HOLD_UID_MISMATCH',
  'HOLD_INTENT_MISMATCH',
  'HOLD_EXPIRED',
  'SESSION_NOT_READ',
] as const;

describe('key overlay labels', () => {
  const WORDS: Record<(typeof HOLDS)[number], string> = {
    HOLD_UNVERIFIED: KEY_HOLD_REFUSED_COPY,
    HOLD_UID_MISMATCH: KEY_HOLD_UID_MISMATCH_COPY,
    HOLD_INTENT_MISMATCH: KEY_HOLD_REFUSED_COPY,
    HOLD_EXPIRED: KEY_HOLD_EXPIRED_COPY,
    SESSION_NOT_READ: KEY_HOLD_REFUSED_COPY,
  };
  it.each(HOLDS)('%s is a refusal, not a lost tag', (code) => {
    expect(deviceCodeLabel(code)).toBe(WORDS[code]);
    const v = keyView({ ...keyStates.keying, phase: 'failed', code, reason: 'failed' });
    expect(v).toMatchObject({ tone: 'refused', label: WORDS[code] });
  });

  it('count mismatch has its own words and no retry', () => {
    expect(deviceCodeLabel(COUNT_MISMATCH)).toBe(KEY_COUNT_MISMATCH_COPY);
    expect(keyView(keyStates['count-mismatch'])).toMatchObject({
      tone: 'failed',
      label: KEY_COUNT_MISMATCH_COPY,
      actions: ['cancel'],
    });
  });

  it('progress and holding use the shared labels', () => {
    expect(keyView(keyStates.keying)?.label).toBe(keyProgressLabel(3, 10));
    expect(keyView(keyStates.holding)).toMatchObject({ label: KEY_HOLD_LABEL, tone: 'hold' });
    expect(keyView(keyStates.done)?.label).toBe(keyDoneLabel(10));
  });

  it('a lost tag asks to keep holding and offers a retry', () => {
    expect(keyView(keyStates.lost)).toMatchObject({
      tone: 'lost',
      label: KEY_HOLD_LABEL,
      actions: ['tryAgain', 'nextTag', 'cancel'],
    });
  });

  it('a refusal after a lost session stays a refusal', () => {
    const v = keyView({ ...keyStates.lost, code: 'HOLD_EXPIRED', reason: 'moved' });
    expect(v?.tone).toBe('refused');
  });

  it('a job code shows its own words, and an idle runner shows nothing', () => {
    expect(keyView(keyStates.refused)?.label).toBe('This tag is already set up elsewhere.');
    expect(keyView(INITIAL)).toBeNull();
  });

  it('the read-back asks to lift on Android and USB, keeps holding on iOS', () => {
    const lift = { transport: 'builtin', ios: false } as const;
    expect(keyView(keyStates.holding, lift)).toMatchObject({
      tone: 'lift',
      label: 'Lift and tap again',
    });
    expect(keyView(keyStates.holding, { transport: 'usb', ios: false })?.tone).toBe('lift');
    expect(keyView(keyStates.holding, { transport: 'builtin', ios: true })?.label).toBe(
      KEY_HOLD_LABEL,
    );
    expect(needsLift({ transport: 'builtin', ios: true })).toBe(false);
  });

  it('every gallery state renders a view', () => {
    for (const s of Object.values(keyStates)) expect(keyView(s)?.label.length).toBeGreaterThan(5);
  });
});

describe('key overlay actions', () => {
  const names = (v: ReturnType<typeof keyView>) => v?.actions;
  it('offers no Try again when retry is off', () => {
    expect(names(keyView(failed('HOLD_EXPIRED', { canRetry: false })))).not.toContain('tryAgain');
    expect(names(keyView(failed('HOLD_EXPIRED')))).toContain('tryAgain');
  });
  it.each(['TAG_DEVICE_CANNOT_KEY', 'TAG_KEY_LIVE_ONLY', 'TAG_KEYSET_REQUIRED'] as const)(
    'offers no Try another tag after %s',
    (code) => {
      expect(names(keyView(failed(code, { canNext: false })))).toEqual(['tryAgain', 'cancel']);
    },
  );
  it('offers Try another tag after a job-level failure, but not after a device refusal', () => {
    expect(names(keyView(failed('TAG_NOT_BLANK')))).toContain('nextTag');
    for (const code of HOLDS) expect(names(keyView(failed(code)))).not.toContain('nextTag');
  });
  it('a lost tag keeps Try another tag when the runner allows it', () => {
    expect(names(keyView(failed(null, { reason: 'moved' })))).toEqual([
      'tryAgain',
      'nextTag',
      'cancel',
    ]);
  });
  it('a cancel mid-write finishes the tag first, with no actions', () => {
    expect(keyView(at({ phase: 'holding', ending: true }))).toMatchObject({
      tone: 'hold',
      label: KEY_ENDING_LABEL,
      actions: [],
    });
  });
  it('a cancelled job shows no card', () => {
    expect(keyView(at({ phase: 'cancelled', endedBy: 'device' }))).toBeNull();
  });
});
