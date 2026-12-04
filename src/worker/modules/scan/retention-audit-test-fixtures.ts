import { vi } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { sealSequenceMax } from './repo-retention-audit.ts';
import {
  kit,
  scenario,
  setupRetentionProof,
} from './repo-scan-retention-proof-setup-test-fixtures.ts';
import { type AuditTally, auditChunk, EMPTY_TALLY, finishAudit } from './retention-audit.ts';

export const send = vi.fn(async () => undefined);
export const sentJobs: unknown[] = [];
export const errors = vi.fn();

export function ctx() {
  const c = createServiceContext(kit.env, { clock: kit.clock });
  return Object.assign(c, { log: { ...c.log, error: errors, info: vi.fn(), warn: vi.fn() } });
}

export async function setupAudit() {
  await setupRetentionProof();
  Object.assign(kit.env, {
    EMAIL: { send },
    EMAIL_FROM: 'noreply@example.test',
    JOBS: { send: async (j: unknown) => void sentJobs.push(j) },
  });
  await run(
    kit.env.DB,
    `INSERT OR IGNORE INTO users (id, name, primary_email, status, created_at, last_roles)
     VALUES ('audit-admin', 'Admin', 'audit-admin@example.test', 'active', 0, '["admin"]')`,
  );
}

/** `n` new scans with their seals; `after` is the sequence just before them, so a test audits only its own. */
export async function fresh(n: number) {
  const after = await sealSequenceMax(kit.env.DB);
  const made = [];
  for (let i = 0; i < n; i++) made.push(await scenario());
  return { after, made, ids: made.map((m) => m.scanId) };
}

export async function auditFrom(after: number): Promise<{ tally: AuditTally; ok: boolean }> {
  const c = ctx();
  const upTo = await sealSequenceMax(kit.env.DB);
  const { next, tally } = await auditChunk(c, after, upTo, EMPTY_TALLY);
  if (next !== null) throw new Error('one chunk expected');
  return { tally, ok: await finishAudit(c, tally, upTo) };
}

/** Runs `sql` with a trigger dropped, then restores it: the test plays a writer that bypasses the app. */
export async function withoutTrigger(name: string, sql: string, params: (string | number)[] = []) {
  const row = await first<{ sql: string }>(
    kit.env.DB,
    "SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = ?",
    [name],
  );
  if (!row) throw new Error(`no trigger ${name}`);
  await run(kit.env.DB, `DROP TRIGGER ${name}`);
  try {
    await run(kit.env.DB, sql, params);
  } finally {
    await run(kit.env.DB, row.sql);
  }
}

export const sealOf = (scanId: string) =>
  first<{ seq: number; org_id: string; mode: string; proof_mac: string }>(
    kit.env.DB,
    'SELECT seq, org_id, mode, proof_mac FROM scan_retention_seals WHERE scan_id = ?',
    [scanId],
  );
