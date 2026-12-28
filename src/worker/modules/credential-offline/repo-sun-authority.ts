import { rowIs } from '../../platform/authority-checks.ts';
import { exists } from '../../platform/authority-cond.ts';
import { all, first, run } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { type Administrator, recordGrant } from './repo-record-trust.ts';

export interface Authority {
  id: string;
  org_id: string;
  mode: 'test';
  tag_id: string;
  keyset_id: string;
  key_version: number;
  binding_id: string;
  assignment_generation: number;
  generation: number;
  verifier_id: string;
  verifier_point: string;
  start_ctr: number;
  created_at: number;
  expires_at: number;
}
export interface Receipt {
  sequence: number;
  counter: number;
  observed_at: number;
  operation_digest: string;
}

export interface Current extends Authority {
  state: 'delegated' | 'frozen' | 'returned';
  return_digest: string | null;
  frozen_at: number | null;
  final_ctr: number | null;
}

export const current = (db: D1Database, org: string, id: string) =>
  first<Current>(db, "SELECT * FROM nfc_sun_authorities WHERE id=? AND org_id=? AND mode='test'", [
    id,
    org,
  ]);

export const head = (db: D1Database, org: string, tagId: string) =>
  first<
    Pick<
      Authority,
      | 'tag_id'
      | 'keyset_id'
      | 'key_version'
      | 'binding_id'
      | 'assignment_generation'
      | 'generation'
      | 'start_ctr'
    >
  >(
    db,
    `SELECT t.id AS tag_id,n.keyset_id,n.key_version,n.ctr AS start_ctr,b.id AS binding_id,b.assignment_generation,
      1+coalesce((SELECT max(generation) FROM nfc_sun_authorities WHERE tag_id=t.id),0) AS generation
    FROM nfc_tags t JOIN nfc_tag_sun n ON n.tag_id=t.id
    JOIN carrier_environments e ON e.tag_id=t.id AND e.state='commissioned'
    JOIN credential_bindings b ON b.credential_id=e.id AND b.state='active'
    WHERE t.org_id=? AND t.mode='test' AND t.id=? AND NOT EXISTS(
      SELECT 1 FROM nfc_sun_authorities pending WHERE pending.tag_id=t.id AND pending.state<>'returned')`,
    [org, tagId],
  );

export async function delegate(ctx: ServiceContext, admin: Administrator, a: Authority) {
  const g = recordGrant(ctx, admin, 'local_delegate', []);
  g.insertSelect(
    'nfc_sun_authorities',
    [
      'id',
      'tag_id',
      'keyset_id',
      'key_version',
      'binding_id',
      'assignment_generation',
      'generation',
      'verifier_id',
      'verifier_point',
      'start_ctr',
      'created_at',
      'expires_at',
      'state',
    ],
    [
      a.id,
      a.tag_id,
      a.keyset_id,
      a.key_version,
      a.binding_id,
      a.assignment_generation,
      a.generation,
      a.verifier_id,
      a.verifier_point,
      a.start_ctr,
      a.created_at,
      a.expires_at,
      'delegated',
    ],
  );
  g.assert('lineage', [exists('nfc_sun_authorities', { id: a.id, state: 'delegated' })]);
  await g.commit();
}

export async function freeze(ctx: ServiceContext, admin: Administrator, a: Authority, at: number) {
  const g = recordGrant(ctx, admin, 'local_return', [
    rowIs('nfc_sun_authorities', a.id, { generation: a.generation, state: 'delegated' }),
  ]);
  g.update('nfc_sun_authorities', {
    where: { id: a.id, state: 'delegated' },
    set: { state: 'frozen', frozen_at: at },
    require: 'one',
  });
  await g.commit();
}

export async function reconcile(
  ctx: ServiceContext,
  admin: Administrator,
  a: Authority,
  receipts: Receipt[],
  digest: string,
) {
  const g = recordGrant(ctx, admin, 'local_return', [
    rowIs('nfc_sun_authorities', a.id, { generation: a.generation, state: 'frozen' }),
  ]);
  for (const r of receipts) {
    g.insertSelect(
      'nfc_sun_authority_receipts',
      ['id', 'authority_id', 'sequence', 'counter', 'observed_at', 'operation_digest'],
      [ctx.ids.id(), a.id, r.sequence, r.counter, r.observed_at, r.operation_digest],
    );
  }
  g.update('nfc_sun_authorities', {
    where: { id: a.id, state: 'frozen' },
    set: {
      state: 'returned',
      returned_at: ctx.clock.now(),
      return_digest: digest,
      receipt_count: receipts.length,
      final_ctr: receipts.at(-1)?.counter ?? a.start_ctr,
    },
    require: 'one',
  });
  await g.commit();
}

export interface LocalHead {
  authority_id: string;
  generation: number;
  counter: number;
  sequence: number;
  frozen_at: number | null;
}

export const localHead = (db: D1Database, a: Authority) =>
  first<LocalHead>(
    db,
    `SELECT authority_id,generation,counter,sequence,frozen_at FROM local_sun_heads
    WHERE tag_id=? AND authority_id=? AND generation=?`,
    [a.tag_id, a.id, a.generation],
  );

export async function install(db: D1Database, a: Authority) {
  await run(
    db,
    `INSERT INTO local_sun_heads(tag_id,authority_id,generation,start_ctr,counter,expires_at)
    VALUES(?,?,?,?,?,?) ON CONFLICT(tag_id) DO UPDATE SET authority_id=excluded.authority_id,
      generation=excluded.generation,start_ctr=excluded.start_ctr,counter=excluded.counter,
      expires_at=excluded.expires_at,sequence=0,frozen_at=NULL
    WHERE local_sun_heads.frozen_at IS NOT NULL AND local_sun_heads.generation+1=excluded.generation
      AND local_sun_heads.counter<=excluded.start_ctr`,
    [a.tag_id, a.id, a.generation, a.start_ctr, a.start_ctr, a.expires_at],
  );
}
export const append = (db: D1Database, a: Authority, r: Receipt) =>
  run(
    db,
    `INSERT INTO local_sun_receipts(authority_id,sequence,counter,observed_at,operation_digest)
    VALUES(?,?,?,?,?)`,
    [a.id, r.sequence, r.counter, r.observed_at, r.operation_digest],
  );
export const finish = (db: D1Database, a: Authority, now: number) =>
  run(
    db,
    `UPDATE local_sun_heads SET frozen_at=? WHERE authority_id=? AND generation=? AND frozen_at IS NULL`,
    [now, a.id, a.generation],
  );
export const journal = (db: D1Database, a: Authority) =>
  all<Receipt>(
    db,
    `SELECT sequence,counter,observed_at,operation_digest FROM local_sun_receipts
    WHERE authority_id=? ORDER BY sequence`,
    [a.id],
  );
