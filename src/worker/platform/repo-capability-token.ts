import { type GrantPart, writePart } from './authority-include.ts';
import { exactStmt } from './db.ts';

export type TokenPurpose = 'pass' | 'bundle' | 'apple-auth' | 'join';

export interface SealRow {
  kekVersion: number;
  iv: Uint8Array;
  wrappedDek: Uint8Array;
  ciphertext: Uint8Array;
}

/** Where each purpose keeps its token and its sealed copy; `kind` is the AAD purpose. */
export const SEALS = {
  pass: {
    table: 'pass_token_seals',
    column: 'pass_id',
    owner: 'passes',
    tokenColumn: 'download_token',
    kind: 'pass-link',
  },
  'apple-auth': {
    table: 'pass_auth_seals',
    column: 'pass_id',
    owner: 'passes',
    tokenColumn: 'auth_token',
    kind: 'apple-auth',
  },
  bundle: {
    table: 'bundle_token_seals',
    column: 'bundle_id',
    owner: 'bundles',
    tokenColumn: 'token',
    kind: 'bundle-link',
  },
  join: {
    table: 'join_link_seals',
    column: 'link_id',
    owner: 'join_links',
    tokenColumn: 'token',
    kind: 'join-link',
  },
} as const;

const COLUMNS = 'org_id, kek_version, iv, wrapped_dek, ciphertext';
const SET = `kek_version = excluded.kek_version, iv = excluded.iv,
       wrapped_dek = excluded.wrapped_dek, ciphertext = excluded.ciphertext`;
const sourceSql = (purpose: TokenPurpose, org: string, tail: string) => {
  const s = SEALS[purpose];
  return `INSERT INTO ${s.table} (${s.column}, ${COLUMNS})
     SELECT t.id, ${org}, ?, ?, ?, ? FROM ${s.owner} t
     WHERE t.id = ? AND t.${s.tokenColumn} = ? ${tail}`;
};
const upsertSql = (purpose: TokenPurpose, org: string, tail: string, own: string) => {
  const s = SEALS[purpose];
  return `${sourceSql(purpose, org, tail)}
     ON CONFLICT(${s.column}) DO UPDATE SET ${SET} WHERE ${s.table}.org_id = ${own}`;
};
const sealParams = (id: string, mac: string, s: SealRow) => [
  s.kekVersion,
  s.iv,
  s.wrappedDek,
  s.ciphertext,
  id,
  mac,
];
const sealValues = (s: SealRow) => [s.kekVersion, s.iv, s.wrappedDek, s.ciphertext];

/**
 * The sealed copy, written inside the grant's batch after the row carries `mac`: it lands only for that
 * row state, so a refused or lost token write never leaves a copy of a token the row does not hold.
 * Re-sealing replaces the tenant's own copy. The second part fails the batch on a key held outside the
 * tenant (a plain insert on a taken key), so the token write never commits without its copy.
 * Include both: `g.include(...sealPart(...))`.
 */
export function sealPart(
  purpose: TokenPurpose,
  id: string,
  mac: string,
  seal: SealRow,
  options: { holder?: boolean } = {},
): [GrantPart, GrantPart] {
  const s = SEALS[purpose];
  // A holder grant is pinned to its pass: the row is named by {pass}, never by a value of the caller.
  if (options.holder) {
    const insert = (tail: string) => `INSERT INTO ${s.table} (${s.column}, ${COLUMNS})
       SELECT {pass}, {org}, ?, ?, ?, ?
       WHERE EXISTS (SELECT 1 FROM ${s.owner} t WHERE t.id = {pass} AND t.${s.tokenColumn} = ?) AND {grant}${tail}`;
    const params = [...sealValues(seal), mac];
    return [
      writePart(
        insert(` ON CONFLICT(${s.column}) DO UPDATE SET ${SET}
         WHERE ${s.table}.${s.column} = {pass} AND ${s.table}.org_id = {org} AND {grant}`),
        params,
      ),
      writePart(
        insert(
          ` AND NOT EXISTS (SELECT 1 FROM ${s.table} x WHERE x.${s.column} = {pass} AND x.org_id = {org})`,
        ),
        params,
      ),
    ];
  }
  const tie = 'AND t.org_id = {org} AND t.mode = {mode} AND {grant}';
  return [
    writePart(upsertSql(purpose, '{org}', tie, '{org}'), sealParams(id, mac, seal)),
    writePart(
      sourceSql(
        purpose,
        '{org}',
        `${tie} AND NOT EXISTS (SELECT 1 FROM ${s.table} x WHERE x.${s.column} = t.id AND x.org_id = {org})`,
      ),
      sealParams(id, mac, seal),
    ),
  ];
}

/** The same write for a caller without a grant; batch it right after the token write. */
export function sealStatement(
  db: D1Database,
  purpose: TokenPurpose,
  id: string,
  mac: string,
  seal: SealRow,
): D1PreparedStatement {
  return exactStmt(
    db,
    upsertSql(purpose, 't.org_id', '', 'excluded.org_id'),
    sealParams(id, mac, seal),
  );
}

export interface SealRaw {
  kek_version: number;
  iv: number[] | ArrayBuffer;
  wrapped_dek: number[] | ArrayBuffer;
  ciphertext: number[] | ArrayBuffer;
}

/** The read of a sealed copy, for a caller that batches it with its own reads. */
export function sealReadStatement(
  db: D1Database,
  purpose: TokenPurpose,
  id: string,
  orgId: string,
): D1PreparedStatement {
  const s = SEALS[purpose];
  return exactStmt(
    db,
    `SELECT kek_version, iv, wrapped_dek, ciphertext FROM ${s.table} WHERE ${s.column} = ? AND org_id = ?`,
    [id, orgId],
  );
}

export function readSeal(
  db: D1Database,
  purpose: TokenPurpose,
  id: string,
  orgId: string,
): Promise<SealRaw | null> {
  return sealReadStatement(db, purpose, id, orgId).first<SealRaw>();
}
