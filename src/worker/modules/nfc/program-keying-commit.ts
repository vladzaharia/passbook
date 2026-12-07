import type { Grant } from '../../platform/authority.ts';
import { exists } from '../../platform/authority-cond.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import { programAudit } from './program-hold.ts';
import { keyingByProgram, moveKeying } from './repo-keying.ts';
import { insertRecord, keyedRecordOf, replaceRecord } from './repo-keying-record.ts';
import type { ProgramAuthority, ProgramRow } from './repo-programs.ts';
import { jobRow } from './repo-tag-jobs.ts';
import { addJobItemDone } from './repo-tag-jobs-write.ts';

/** What a blank's commit adds to its batch: the record of how the tag was keyed (and, for a job, its item). */
export async function keyedEffects(
  ctx: ServiceContext,
  g: Grant,
  a: ProgramAuthority,
  row: ProgramRow,
  tagId: string,
  now: number,
): Promise<void> {
  if (a.keying) {
    moveKeying(g, a.keying.id, { status: 'keyed', tagId, at: now });
    const job = a.jobId ? await jobRow(ctx.env.DB, a.orgId, a.mode, a.jobId) : null;
    if (job) addJobItemDone(g, job, now);
    grantedAudit(
      g,
      ctx,
      {
        ...programAudit(a, row, 'tag.keyed_on_device', {
          jobId: a.jobId,
          scannerId: a.actor.id,
          transport: a.keying.transport,
          keysetId: row.keysetId,
          tagId,
        }),
        targetType: 'tag',
        targetId: tagId,
      },
      [exists('nfc_tag_keying', { id: a.keying.id, status: 'keyed' })],
    );
    return;
  }
  if (a.actor.type === 'api_key') {
    // A station finishing a blank a key job tore: that keying row is the record, and it stays `via device`.
    const torn = await keyingByProgram(ctx.env.DB, a.orgId, a.mode, row.id);
    if (torn) {
      moveKeying(g, torn.id, { status: 'keyed', tagId, at: now });
      // The row lapsed in a race: the tag does not commit without its record.
      g.assert('stale', [
        exists('nfc_tag_keying', { id: torn.id, status: 'keyed', tag_id: tagId }),
      ]);
      return;
    }
    insertRecord(g, {
      id: ctx.ids.id(),
      via: 'station',
      tagId,
      tagRef: row.tagRef,
      hint: row.hint,
      keysetId: row.keysetId,
      programId: row.id,
      apiKeyId: a.actor.id,
      now,
    });
  }
}

/** A station's rekey of a tag a device keyed: the device's record is replaced by the station's. */
export async function rekeyRecord(
  ctx: ServiceContext,
  g: Grant,
  a: ProgramAuthority,
  row: ProgramRow,
  tagId: string,
  now: number,
): Promise<void> {
  if (a.actor.type !== 'api_key') return;
  const old = await keyedRecordOf(ctx.env.DB, a.orgId, a.mode, tagId);
  if (old?.via !== 'device') return;
  replaceRecord(g, old.id);
  insertRecord(g, {
    id: ctx.ids.id(),
    via: 'station',
    tagId,
    tagRef: row.tagRef,
    hint: row.hint,
    keysetId: row.keysetId,
    programId: row.id,
    apiKeyId: a.actor.id,
    now,
  });
}
