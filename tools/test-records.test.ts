import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import {
  RecordSnapshotSchema,
  RecordTrustProposalSchema,
} from '../src/shared/contracts/credential-offline.ts';
import { RecordIssueRequestSchema } from '../src/shared/contracts/record-issue.ts';
import { testRecordFiles } from './test-records.ts';

const now = Date.UTC(2026, 9, 4);
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true });
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'test-record-issuer-'));
  roots.push(root);
  const source = {
    orgId: '019a0000-0000-7000-8000-000000000001',
    passId: 'pass',
    templateId: 'template',
    bindingId: 'binding',
    assignmentId: 'assignment',
    assignmentGeneration: 1,
    ownerGeneration: 1,
    credentialId: 'credential',
    credentialGeneration: 1,
    // The Console displays an organization-scoped digest prefix, independent of the UID.
    hint: '7F3A',
  };
  const request = { uid: '04aabbccddeeff', jobId: 'first-write', chip: 'ntag213' };
  const assignment = join(root, 'assignment.json');
  const write = join(root, 'write.json');
  const batch = join(root, '.secrets', 'test-records', 'morning');
  const local = join(batch, 'private');
  const imports = join(batch, 'console');
  writeFileSync(assignment, JSON.stringify(source));
  writeFileSync(write, JSON.stringify(request));
  const prepare = (name = 'morning') =>
    testRecordFiles(root, ['prepare', name, 'rink', '1', assignment], now);
  const issue = (at = now) => testRecordFiles(root, ['job', 'morning', assignment, write], at);
  return { root, assignment, write, local, imports, source, request, prepare, issue };
}

const read = (folder: string, file: string): unknown =>
  JSON.parse(readFileSync(join(folder, file), 'utf8'));

it('keeps the issuer secret separate and produces exactly the files accepted by the Test Console', async () => {
  const f = fixture();
  expect(await f.prepare()).not.toContain(f.source.bindingId);
  expect(readdirSync(f.imports).sort()).toEqual(['catalog.json', 'trust.json']);
  expect(readdirSync(f.local).sort()).toEqual(['batch.json', 'keyring.json']);
  const trust = RecordTrustProposalSchema.parse(read(f.imports, 'trust.json'));
  const catalog = RecordSnapshotSchema.parse(read(f.imports, 'catalog.json'));
  expect(catalog.scope).toEqual({ ...trust.scope, mode: 'test', profile: 'basic' });
  const keyring = read(f.local, 'keyring.json');
  expect(keyring).toEqual([
    expect.objectContaining({
      ...trust.keys[0],
      scope: trust.scope,
      purpose: 'record',
      privateKey: expect.any(String),
    }),
  ]);
  for (const dir of [f.local, f.imports]) {
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    for (const path of readdirSync(dir)) expect(statSync(join(dir, path)).mode & 0o777).toBe(0o600);
  }
  await expect(f.prepare()).rejects.toThrow();
  expect(await f.issue()).not.toContain(f.request.uid);
  const files = readdirSync(f.imports);
  expect(files).toHaveLength(3);
  const filename = files.find((p) => /^write-[a-f0-9]{16}\.json$/.test(p));
  if (!filename) throw new Error('Missing Test job.');
  const issue = RecordIssueRequestSchema.parse(read(f.imports, filename));
  expect(issue).toMatchObject({
    scope: trust.scope,
    bindingId: f.source.bindingId,
    uid: f.request.uid,
    jobId: f.request.jobId,
    step: 1,
  });
  for (const path of files)
    expect(readFileSync(join(f.imports, path), 'utf8')).not.toContain('privateKey');
  await expect(f.issue()).rejects.toThrow();
});

it('refuses stale assignments, a malformed UID and an expired batch before writing a job', async () => {
  const f = fixture();
  await f.prepare();
  await expect(f.issue(now + 8 * 3_600_000)).rejects.toThrow();
  writeFileSync(f.write, JSON.stringify({ ...f.request, uid: '08112233' }));
  await expect(f.issue()).rejects.toThrow();
  writeFileSync(f.write, JSON.stringify(f.request));
  writeFileSync(f.assignment, JSON.stringify({ ...f.source, ownerGeneration: 2 }));
  await expect(f.issue()).rejects.toThrow();
  expect(readdirSync(f.imports)).toHaveLength(2);
});

it('rejects names that escape the private directory, symlinks and non-assignment data', async () => {
  const f = fixture();
  await expect(f.prepare('../other')).rejects.toThrow();
  writeFileSync(f.assignment, JSON.stringify({ ...f.source, extra: 'private' }));
  await expect(f.prepare()).rejects.toThrow();
  writeFileSync(f.assignment, JSON.stringify(f.source));
  symlinkSync(f.root, join(f.root, '.secrets', 'test-records', 'alias'));
  await expect(f.prepare('alias')).rejects.toThrow();
});
