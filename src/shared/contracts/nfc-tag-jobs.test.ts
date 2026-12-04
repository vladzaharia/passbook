import { describe, expect, it } from 'vitest';
import {
  CreateTagJobSchema,
  isLiveTagJobState,
  SCAN_TAG_JOB_CURRENT_PATH,
  ScanTagJobCurrentSchema,
  ScanTagJobSchema,
  ScanTagJobStartedSchema,
  ScanTagJobStartResponseSchema,
  ScanTagJobStartSchema,
  scanTagJobTagsPath,
  TAG_JOB_ERROR_CODES,
  TagDeviceReportSchema,
  TagDeviceSchema,
  TagJobAnyErrorCodeSchema,
  TagJobProgramStartSchema,
  TagJobSchema,
  TagWriteCapabilitySchema,
  tagJobCancelPath,
  tagJobPath,
  tagJobTakeOverPath,
} from './nfc-tag-jobs.ts';
import { ScanLiveMessageSchema } from './scan-setups.ts';

const id = '01890f47-0000-7000-8000-000000000001';
const dev = '01890f47-0000-7000-8000-000000000002';
const read = { uid: 'E0040100A1B2C3D4', tech: 'v', type: 'type5', source: 'native' } as const;
const source = {
  source: 'builtin',
  transport: 'nfc',
  tiers: ['basic', 'secure'],
  lockable: true,
  program: true,
  holdVerified: true,
} as const;

describe('CreateTagJobSchema', () => {
  it('write needs a pass and defaults lock to none', () => {
    const ok = CreateTagJobSchema.safeParse({ deviceId: dev, kind: 'write', passId: id });
    expect(ok.success && ok.data.lock).toBe('none');
    expect(CreateTagJobSchema.safeParse({ deviceId: dev, kind: 'write' }).success).toBe(false);
    for (const extra of [{ count: 2 }, { tagId: id }]) {
      expect(
        CreateTagJobSchema.safeParse({ deviceId: dev, kind: 'write', passId: id, ...extra })
          .success,
      ).toBe(false);
    }
    for (const lock of ['none', 'password', 'permanent']) {
      expect(
        CreateTagJobSchema.safeParse({
          deviceId: dev,
          kind: 'write',
          passId: id,
          lock,
          binding: 'user',
        }).success,
      ).toBe(true);
    }
    expect(
      CreateTagJobSchema.safeParse({ deviceId: dev, kind: 'write', passId: id, lock: 'forever' })
        .success,
    ).toBe(false);
  });
  it('spares takes a count of 1 to 50 and no pass', () => {
    const spares = { deviceId: dev, kind: 'spares' };
    expect(CreateTagJobSchema.safeParse({ ...spares, count: 1 }).success).toBe(true);
    expect(CreateTagJobSchema.safeParse({ ...spares, count: 50, lock: 'password' }).success).toBe(
      true,
    );
    for (const count of [0, 51, 1.5]) {
      expect(CreateTagJobSchema.safeParse({ ...spares, count }).success).toBe(false);
    }
    expect(CreateTagJobSchema.safeParse(spares).success).toBe(false);
    for (const extra of [{ passId: id }, { binding: 'pass' }, { tagId: id }]) {
      expect(CreateTagJobSchema.safeParse({ ...spares, count: 2, ...extra }).success).toBe(false);
    }
  });
  it('rekey takes a tag and nothing else', () => {
    const rekey = { deviceId: dev, kind: 'rekey', tagId: id };
    expect(CreateTagJobSchema.safeParse(rekey).success).toBe(true);
    expect(CreateTagJobSchema.safeParse({ deviceId: dev, kind: 'rekey' }).success).toBe(false);
    for (const extra of [{ passId: id }, { count: 1 }, { binding: 'pass' }, { lock: 'password' }]) {
      expect(CreateTagJobSchema.safeParse({ ...rekey, ...extra }).success).toBe(false);
    }
  });
  it('refuses unknown fields and kinds', () => {
    expect(
      CreateTagJobSchema.safeParse({ deviceId: dev, kind: 'write', passId: id, idem: 'x' }).success,
    ).toBe(false);
    expect(CreateTagJobSchema.safeParse({ deviceId: dev, kind: 'key', tagId: id }).success).toBe(
      false,
    );
    expect(CreateTagJobSchema.safeParse({ kind: 'write', passId: id }).success).toBe(false);
  });
});

const job = {
  id,
  kind: 'spares',
  state: 'active',
  mode: 'live',
  deviceId: dev,
  deviceName: 'Front desk iPad',
  passId: null,
  passTitle: null,
  tagId: null,
  binding: null,
  lock: 'password',
  targetCount: 10,
  doneCount: 3,
  createdAt: 1,
  expiresAt: 2,
  shownAt: 1,
  lastDeviceAt: 1,
  endedAt: null,
  endedBy: null,
  errorCode: null,
  takeOver: false,
};

describe('TagJobSchema', () => {
  it('parses a job and defaults hints', () => {
    const parsed = TagJobSchema.parse(job);
    expect(parsed.hints).toEqual([]);
    expect(TagJobSchema.parse({ ...job, hints: ['A1B2'] }).hints).toEqual(['A1B2']);
  });
  it('refuses unknown states, bad codes and a count over 50', () => {
    expect(TagJobSchema.safeParse({ ...job, state: 'paused' }).success).toBe(false);
    expect(TagJobSchema.safeParse({ ...job, errorCode: 'NOPE' }).success).toBe(false);
    expect(TagJobSchema.safeParse({ ...job, targetCount: 51 }).success).toBe(false);
    expect(TagJobSchema.safeParse({ ...job, endedBy: 'api' }).success).toBe(false);
  });
  it('takes job, write and tag codes as an end code', () => {
    for (const code of [...TAG_JOB_ERROR_CODES, 'TAG_READ_ONLY', 'TAG_LOST']) {
      expect(TagJobAnyErrorCodeSchema.safeParse(code).success).toBe(true);
    }
  });
  it('knows which states are live', () => {
    expect(isLiveTagJobState('pending') && isLiveTagJobState('active')).toBe(true);
    expect(
      ['done', 'cancelled', 'expired', 'failed'].some((s) => isLiveTagJobState(s as 'done')),
    ).toBe(false);
  });
});

describe('capability and devices', () => {
  it('takes the sources of 2.1 and refuses a stray key', () => {
    expect(TagWriteCapabilitySchema.safeParse({ sources: [source] }).success).toBe(true);
    expect(
      TagWriteCapabilitySchema.safeParse({
        sources: [{ ...source, source: 'reader', transport: 'usb', model: 'acr1555u' }],
      }).success,
    ).toBe(true);
    expect(TagWriteCapabilitySchema.safeParse({ sources: [{ ...source, extra: 1 }] }).success).toBe(
      false,
    );
    expect(
      TagWriteCapabilitySchema.safeParse({ sources: [{ ...source, transport: 'wedge' }] }).success,
    ).toBe(false);
    expect(
      TagWriteCapabilitySchema.safeParse({ sources: [{ ...source, tiers: ['x'] }] }).success,
    ).toBe(false);
    expect(TagDeviceReportSchema.safeParse({ tagWrite: { sources: [] } }).success).toBe(true);
    expect(TagDeviceReportSchema.safeParse({ sources: [] }).success).toBe(false);
  });
  it('lists a device with its unavailable reason', () => {
    const device = {
      id: dev,
      name: 'Front desk iPad',
      sessionName: null,
      mode: 'live',
      role: 'desk',
      atDoor: false,
      online: true,
      unavailable: null,
      sources: [source],
      reportedAt: 5,
      lastUsedAt: null,
    };
    expect(TagDeviceSchema.safeParse(device).success).toBe(true);
    for (const unavailable of [
      'type',
      'mode',
      'offline',
      'stale',
      'no_write',
      'requests_off',
      'busy',
    ]) {
      expect(TagDeviceSchema.safeParse({ ...device, unavailable }).success).toBe(true);
    }
    expect(TagDeviceSchema.safeParse({ ...device, unavailable: 'screen' }).success).toBe(false);
  });
});

describe('device view and start', () => {
  const view = {
    id,
    kind: 'write',
    state: 'pending',
    passTitle: 'Gym pass',
    holderInitials: 'AB',
    binding: 'pass',
    lock: 'none',
    targetCount: 1,
    doneCount: 0,
    requestedByName: 'Sam',
    expiresAt: 9,
    takeOver: false,
  };
  it('shows the title and initials, and drops other fields', () => {
    const parsed = ScanTagJobSchema.parse({ ...view, holderEmail: 'a@b.c' });
    expect(parsed).not.toHaveProperty('holderEmail');
    expect(ScanTagJobSchema.safeParse({ ...view, holderInitials: 'ABCDE' }).success).toBe(false);
    expect(ScanTagJobCurrentSchema.safeParse({ job: null }).success).toBe(true);
    expect(ScanTagJobCurrentSchema.safeParse({ job: view }).success).toBe(true);
  });
  it('the start is exactly idem and read', () => {
    const body = { idem: 'idem-0001', read };
    expect(ScanTagJobStartSchema.safeParse(body).success).toBe(true);
    for (const extra of [
      { bind: { passId: id, scope: 'pass' } },
      { lock: 'password' },
      { passId: id },
      { typeId: id },
      { count: 3 },
      { tag: read },
    ]) {
      expect(ScanTagJobStartSchema.safeParse({ ...body, ...extra }).success).toBe(false);
    }
    expect(ScanTagJobStartSchema.safeParse({ read }).success).toBe(false);
    expect(ScanTagJobStartSchema.safeParse({ idem: 'short', read }).success).toBe(false);
    expect(ScanTagJobStartSchema.safeParse({ idem: 'idem-0001' }).success).toBe(false);
  });
  it('the program variant is jobId, idem and read', () => {
    const body = { jobId: id, idem: 'idem-0001', read };
    expect(TagJobProgramStartSchema.safeParse(body).success).toBe(true);
    expect(TagJobProgramStartSchema.safeParse({ ...body, purpose: 'rekey' }).success).toBe(false);
    expect(TagJobProgramStartSchema.safeParse({ ...body, keysetId: id }).success).toBe(false);
    expect(TagJobProgramStartSchema.safeParse({ idem: 'idem-0001', read }).success).toBe(false);
  });
  it('the start response adds password candidates, or is a link', () => {
    const started = {
      id,
      tier: 'basic',
      expiresAt: 9,
      payload: { type: 'U', value: 'https://passbook.mobile/t/abc' },
      lock: 'password',
      password: { pwd: '01020304', pack: '0506' },
    };
    expect(ScanTagJobStartedSchema.safeParse(started).success).toBe(true);
    const withPrev = {
      ...started,
      passwordSource: 'own',
      previousPasswords: [{ pwd: 'AABBCCDD', pack: 'EEFF' }],
    };
    expect(ScanTagJobStartResponseSchema.safeParse(withPrev).success).toBe(true);
    expect(
      ScanTagJobStartedSchema.safeParse({ ...withPrev, passwordSource: 'foreign' }).success,
    ).toBe(false);
    expect(
      ScanTagJobStartedSchema.safeParse({
        ...started,
        previousPasswords: [{ pwd: 'AA', pack: 'EEFF' }],
      }).success,
    ).toBe(false);
    expect(
      ScanTagJobStartResponseSchema.safeParse({
        linked: true,
        tier: 'secure',
        hint: 'A1B2',
        scope: 'pass',
        bindingId: id,
      }).success,
    ).toBe(true);
    expect(ScanTagJobStartResponseSchema.safeParse({ linked: true }).success).toBe(false);
  });
});

describe('paths', () => {
  it('encode the id', () => {
    expect(tagJobPath('a/b')).toBe('/nfc/tag-jobs/a%2Fb');
    expect(tagJobCancelPath(id)).toBe(`/nfc/tag-jobs/${id}/cancel`);
    expect(tagJobTakeOverPath(id)).toBe(`/nfc/tag-jobs/${id}/take-over`);
    expect(scanTagJobTagsPath(id)).toBe(`/scan/tag-jobs/${id}/tags`);
    expect(SCAN_TAG_JOB_CURRENT_PATH).toBe('/scan/tag-jobs/current');
  });
});

describe('live arm', () => {
  it('round-trips the three tagJob messages', () => {
    for (const tagJob of [
      { id, expiresAt: 5 },
      { id, expiresAt: 5, takeOver: true },
      { id, cancelled: true },
    ]) {
      expect(ScanLiveMessageSchema.parse({ tagJob })).toEqual({ tagJob });
    }
    expect(ScanLiveMessageSchema.safeParse({ tagJob: { id } }).success).toBe(false);
    expect(ScanLiveMessageSchema.safeParse({ tagJob: { id, cancelled: false } }).success).toBe(
      false,
    );
  });
  it('still parses the existing live messages', () => {
    for (const msg of [
      { cursor: null, rows: [] },
      { control: 'reset' },
      { enroll: { id, expiresAt: 5 } },
      { enroll: { id, cancelled: true } },
      { resolved: { of: id, outcome: 'ok', by: { staff: null, device: 'd' } } },
    ]) {
      expect(ScanLiveMessageSchema.safeParse(msg).success).toBe(true);
    }
  });
});
