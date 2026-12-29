import { createHash } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { BlankStockUidSchema } from '../src/shared/contracts/carriers.ts';
import { IdSchema } from '../src/shared/contracts/common.ts';
import {
  RecordSnapshotSchema,
  RecordTrustProposalSchema,
} from '../src/shared/contracts/credential-offline.ts';
import { RecordAssignmentSchema } from '../src/shared/contracts/record-assignments.ts';
import { RecordSubjectsSchema } from '../src/shared/credential-offline-subjects.ts';
import { prepareRecordFiles, prepareRecordJob } from './lib/test-record-files.ts';

const batchName = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,47}$/);
const jobSchema = z.strictObject({
  jobId: IdSchema,
  chip: z.enum(['ntag213', 'ntag215', 'ntag216']),
  uid: BlankStockUidSchema,
});
const manifest = z.strictObject({
  trust: RecordTrustProposalSchema,
  snapshot: RecordSnapshotSchema,
  subjects: RecordSubjectsSchema.min(1).max(128),
});
const help = [
  'node tools/test-records.ts prepare <batch> <audience> <epoch> <assignment.json> [...]',
  'node tools/test-records.ts job <batch> <assignment.json> <write.json>',
].join('\n');

function read(path: string): unknown {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > 512 * 1024) throw new Error('Invalid input file.');
    return JSON.parse(readFileSync(fd, 'utf8').replace(/^\uFEFF/, ''));
  } finally {
    closeSync(fd);
  }
}

// Every directory below .secrets belongs to the operator. Never reuse another batch.
function directory(path: string, create: 'new' | 'reuse' | 'read') {
  if (create !== 'read') {
    try {
      mkdirSync(path, { mode: 0o700 });
    } catch (error) {
      if (
        create !== 'reuse' ||
        !(error instanceof Error && 'code' in error && error.code === 'EEXIST')
      )
        throw error;
    }
  }
  const state = lstatSync(path);
  if (!state.isDirectory() || (state.mode & 0o077) !== 0 || state.uid !== process.getuid?.())
    throw new Error('Use a private directory.');
  return path;
}

function save(path: string, value: unknown) {
  writeFileSync(path, JSON.stringify(value), { flag: 'wx', mode: 0o600 });
}

async function prepare(batch: string, args: string[], now: number) {
  const [audience, epoch, ...files] = args;
  if (!audience || !epoch || !/^[1-9]\d?$/.test(epoch) || !files.length || files.length > 128)
    throw new Error(help);
  const assignments = files.map((file) => RecordAssignmentSchema.parse(read(file)));
  const { recordKey, ...plan } = await prepareRecordFiles(
    assignments,
    audience,
    Number(epoch),
    now,
  );
  const pin = plan.trust.keys.find((k) => k.purpose === 'record');
  if (!pin) throw new Error('No Test record key.');
  const privateKey = Buffer.from(await crypto.subtle.exportKey('pkcs8', recordKey)).toString(
    'base64url',
  );
  directory(batch, 'new');
  const custody = directory(join(batch, 'private'), 'new');
  const imports = directory(join(batch, 'console'), 'new');
  save(join(custody, 'keyring.json'), [{ ...pin, scope: plan.trust.scope, privateKey }]);
  save(join(custody, 'batch.json'), manifest.parse(plan));
  save(join(imports, 'trust.json'), plan.trust);
  save(join(imports, 'catalog.json'), plan.snapshot);
  return 'Prepared Test keys and catalog. Only import files from console/.';
}

async function issue(batch: string, args: string[], now: number) {
  if (args.length !== 2 || !args[0] || !args[1]) throw new Error(help);
  const assignment = RecordAssignmentSchema.parse(read(args[0]));
  const write = jobSchema.parse(read(args[1]));
  const custody = directory(join(batch, 'private'), 'read');
  const imports = directory(join(batch, 'console'), 'read');
  const plan = manifest.parse(read(join(custody, 'batch.json')));
  // Only the server can match the UID to its scoped reference. The hint is for display.
  const subject = plan.subjects.find((s) => s.bindingId === assignment.bindingId);
  const template = plan.snapshot.catalogs
    .find((p) => p.catalog.version === subject?.units[0]?.catalog)
    ?.catalog.products.find((p) => p.product === subject?.units[0]?.product)?.resource;
  if (
    !subject ||
    assignment.orgId !== plan.trust.scope.orgId ||
    assignment.templateId !== template ||
    subject.assignmentId !== assignment.assignmentId ||
    subject.credentialId !== assignment.credentialId ||
    subject.assignmentGeneration !== assignment.assignmentGeneration ||
    subject.credentialGeneration !== assignment.credentialGeneration ||
    subject.ownerGeneration !== assignment.ownerGeneration
  )
    throw new Error('Check the assignment and card.');
  const request = await prepareRecordJob(
    { ...plan, ...write, bindingId: assignment.bindingId },
    now,
  );
  const label = createHash('sha256').update(write.jobId).digest('hex').slice(0, 16);
  save(join(imports, `write-${label}.json`), request);
  return `Prepared Test write-${label}.json.`;
}

/** Only the isolated issuer receives the record key. No deployment or remote request. */
export async function testRecordFiles(root: string, args: string[], now: number) {
  const [action, name, ...rest] = args;
  if (action !== 'prepare' && action !== 'job') throw new Error(help);
  const slug = batchName.parse(name);
  if (!process.getuid) throw new Error('An owner-only file system is required.');
  const base = join(root, '.secrets');
  // The shared secrets folder may already exist. Its children have their own private permissions.
  if (action === 'prepare') mkdirSync(base, { mode: 0o700, recursive: true });
  const stat = lstatSync(base);
  if (!stat.isDirectory() || stat.uid !== process.getuid())
    throw new Error('Invalid secrets directory.');
  const folder = directory(join(base, 'test-records'), action === 'prepare' ? 'reuse' : 'read');
  const batch = join(folder, slug);
  return action === 'prepare'
    ? prepare(batch, rest, now)
    : issue(directory(batch, 'read'), rest, now);
}

if (import.meta.main) {
  if (process.argv[2] === '--help') console.log(help);
  else {
    try {
      console.log(
        await testRecordFiles(join(import.meta.dirname, '..'), process.argv.slice(2), Date.now()),
      );
    } catch {
      // Neither Zod, crypto nor filesystem diagnostics are safe to echo here.
      console.error(
        'Test files were not prepared. Check the inputs, private directory and unused batch or job.',
      );
      process.exitCode = 1;
    }
  }
}
