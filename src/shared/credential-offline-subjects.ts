import { z } from 'zod';
import { IdSchema } from './contracts/common.ts';
import {
  type CredentialOfflineScope,
  CredentialOfflineScopeSchema,
} from './contracts/credential-offline.ts';
import { bytesToHex } from './tag-record.ts';

const Generation = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const Byte = z.number().int().min(0).max(255);
const Word = z.number().int().min(0).max(65535);
const Unit = z.strictObject({
  catalog: Byte,
  product: Word,
  unit: Word,
  startHours: Byte,
  durationHours: Byte.min(1),
});

export const RecordSubjectSchema = z.strictObject({
  bindingId: IdSchema,
  assignmentId: IdSchema,
  assignmentGeneration: Generation.min(1),
  credentialId: IdSchema,
  ownerGeneration: Generation,
  credentialGeneration: Generation,
  units: z.array(Unit).min(1).max(8),
});
export type RecordSubject = z.infer<typeof RecordSubjectSchema>;

export const RecordSubjectsSchema = z
  .array(RecordSubjectSchema)
  .max(50_000)
  .refine((subjects) => {
    const assignments = new Set<string>();
    const credentials = new Set<string>();
    let previous = '';
    for (const subject of subjects) {
      if (
        subject.bindingId <= previous ||
        assignments.has(subject.assignmentId) ||
        credentials.has(subject.credentialId)
      )
        return false;
      previous = subject.bindingId;
      assignments.add(subject.assignmentId);
      credentials.add(subject.credentialId);
      const aliases = new Set<number>();
      let position = -1;
      for (const entry of subject.units) {
        const alias = entry.catalog * 65536 + entry.unit;
        const order = (entry.catalog * 65536 + entry.product) * 65536 + entry.unit;
        if (aliases.has(alias) || order <= position || entry.startHours + entry.durationHours > 255)
          return false;
        aliases.add(alias);
        position = order;
      }
    }
    return true;
  }, 'Expected ordered, unique assignments and units.');

export async function subjectsDigest(
  scope: CredentialOfflineScope,
  subjects: readonly RecordSubject[],
) {
  const s = CredentialOfflineScopeSchema.parse(scope);
  const rows = RecordSubjectsSchema.parse(subjects).map((row) => [
    row.bindingId,
    row.assignmentId,
    row.assignmentGeneration,
    row.credentialId,
    row.ownerGeneration,
    row.credentialGeneration,
    row.units.map((unit) => [
      unit.catalog,
      unit.product,
      unit.unit,
      unit.startHours,
      unit.durationHours,
    ]),
  ]);
  const input = new TextEncoder().encode(
    JSON.stringify(['PBTR-SUBJECTS-1', [s.orgId, s.mode, s.audience, s.profile, s.epoch], rows]),
  );
  return bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256', input as BufferSource)));
}
