import { describe, expect, it } from 'vitest';
import {
  CreateTagJobSchema,
  ScanTagJobStartResponseSchema,
  TAG_JOB_ERROR_CODES,
  TagDeviceReportSchema,
  TagHintSchema,
  TagJobAnyErrorCodeSchema,
  TagJobProgramStartSchema,
  TagJobSchema,
} from './nfc-tag-jobs.ts';

const id = '01890f47-0000-7000-8000-000000000001';
const program = {
  jobId: id,
  uid: 'E0040100A1B2C3D4',
  version: 'a'.repeat(56),
  sig: 'b'.repeat(112),
  auth1: 'c'.repeat(32),
  idem: 'idem-0001',
};
const job = {
  id,
  kind: 'rekey',
  state: 'active',
  mode: 'live',
  deviceId: id,
  deviceName: 'Desk',
  passId: null,
  passTitle: null,
  tagId: id,
  tagHint: 'A1B2',
  binding: null,
  lock: 'none',
  targetCount: 1,
  doneCount: 0,
  createdAt: 1,
  expiresAt: 2,
  shownAt: 1,
  lastDeviceAt: 1,
  endedAt: null,
  endedBy: null,
  errorCode: null,
  lastItem: null,
  takeOver: false,
};

describe('rekey program start', () => {
  it('is the P6 start without purpose, keyset and scope, plus the job', () => {
    expect(TagJobProgramStartSchema.safeParse(program).success).toBe(true);
    expect(TagJobProgramStartSchema.safeParse({ ...program, transport: 'nfc' }).success).toBe(true);
    for (const extra of [
      { purpose: 'rekey' },
      { keysetId: id },
      { scope: 'all' },
      { bind: { passId: id } },
      { read: { uid: program.uid } },
    ]) {
      expect(TagJobProgramStartSchema.safeParse({ ...program, ...extra }).success).toBe(false);
    }
    const { auth1: _auth1, ...noAuth } = program;
    expect(TagJobProgramStartSchema.safeParse(noAuth).success).toBe(false);
    const { jobId: _jobId, ...noJob } = program;
    expect(TagJobProgramStartSchema.safeParse(noJob).success).toBe(false);
  });
});

describe('end codes', () => {
  it('takes the program, hold and job-retry families once each', () => {
    for (const code of [
      'TAG_PROGRAM_FAILED',
      'TAG_MOVED',
      'TAG_PROGRAM_EXPIRED',
      'TAG_JOB_TAG_RETRIES',
    ]) {
      expect(TagJobAnyErrorCodeSchema.safeParse(code).success).toBe(true);
    }
    expect(TagJobAnyErrorCodeSchema.safeParse('HOLD_UNVERIFIED').success).toBe(true);
    expect(TAG_JOB_ERROR_CODES).not.toContain('TAG_BOUND');
    expect(TagJobAnyErrorCodeSchema.options.length).toBe(
      new Set(TagJobAnyErrorCodeSchema.options).size,
    );
  });
});

describe('end code type', () => {
  it('is the union of the code lists, not a string', () => {
    const parsed = TagJobSchema.parse(job);
    // @ts-expect-error a made-up code is not an end code
    const bad: typeof parsed.errorCode = 'NOT_A_CODE';
    expect(bad).toBe('NOT_A_CODE');
    const ok: typeof parsed.errorCode = 'TAG_MOVED';
    expect(ok).toBe('TAG_MOVED');
  });
});

describe('job view', () => {
  it('carries the rekey tag hint and the last item', () => {
    expect(TagJobSchema.safeParse(job).success).toBe(true);
    expect(TagJobSchema.safeParse({ ...job, tagHint: 'xyz' }).success).toBe(false);
    const lastItem = {
      via: 'write',
      state: 'aborted',
      reason: 'failed',
      errorCode: 'TAG_READBACK_MISMATCH',
      at: 5,
    };
    expect(TagJobSchema.safeParse({ ...job, lastItem }).success).toBe(true);
    expect(TagJobSchema.safeParse({ ...job, lastItem: { ...lastItem, via: 'x' } }).success).toBe(
      false,
    );
  });
  it('rekey names no keyset', () => {
    const body = { deviceId: id, kind: 'rekey', tagId: id };
    expect(CreateTagJobSchema.safeParse(body).success).toBe(true);
    expect(CreateTagJobSchema.safeParse({ ...body, keysetId: id }).success).toBe(false);
  });
});

describe('device shapes', () => {
  it('a linked spare is Secure only', () => {
    const linked = { linked: true, tier: 'secure', hint: 'A1B2', scope: 'pass', bindingId: id };
    expect(ScanTagJobStartResponseSchema.safeParse(linked).success).toBe(true);
    expect(ScanTagJobStartResponseSchema.safeParse({ ...linked, tier: 'basic' }).success).toBe(
      false,
    );
  });
  it('a capability report drops an unknown field and still parses', () => {
    const report = { tagWrite: { sources: [], later: 1 }, other: true };
    expect(TagDeviceReportSchema.parse(report)).toEqual({ tagWrite: { sources: [] } });
    expect(TagHintSchema.safeParse('A1B2').success).toBe(true);
    expect(TagHintSchema.safeParse('a1b2').success).toBe(false);
  });
});
