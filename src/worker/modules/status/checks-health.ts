import {
  decryptSecret,
  encryptSecret,
  loadKekRing,
  macPreviousVersion,
} from '../../platform/crypto.ts';
import { all } from '../../platform/db.ts';
import { EVIDENCE_ROOT, macKeyProblems } from '../../platform/mac-key-config.ts';
import { macRootVersions } from '../../platform/mac-roots.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { Draft } from './checks.ts';
import { staffPinsOnRoot } from './repo.ts';
import { DLQ_KEEP_MS } from './repo-hooks.ts';

/** Present and usable: the ring loads and a round trip decrypts. Reports versions, never key material. */
export async function checkKek(ctx: ServiceContext): Promise<Draft> {
  const base = { id: 'kek', kind: 'build', label: 'Encryption key' } as const;
  try {
    const ring = await loadKekRing(ctx.env);
    const probe = new TextEncoder().encode('status');
    const sealed = await encryptSecret(ring, probe, 'status:kek');
    const opened = await decryptSecret(ring, sealed, 'status:kek');
    if (opened.length !== probe.length) throw new Error('KEK round trip mismatch');
    const env = ctx.env as {
      MAC_KEY_VERSION?: string;
      MAC_KEY_VERSION_PREVIOUS?: string;
      PRINT_CODE_MIN_VERSION?: string;
    };
    const macProblems = macKeyProblems(
      {
        pin: env.MAC_KEY_VERSION,
        previous: env.MAC_KEY_VERSION_PREVIOUS,
        printFloor: env.PRINT_CODE_MIN_VERSION,
      },
      macRootVersions(ctx.env),
    );
    if (macProblems.length > 0) {
      ctx.log.error('status.mac_key_config', { code: 'MAC_KEY_CONFIG_INVALID' });
      return { ...base, state: 'failing', detail: macProblems.join(' ') };
    }
    const data = { currentVersion: ring.current, versions: ring.keys.size };
    // During a rotation, staff PINs hashed under the previous root must be reset before it is unset.
    const previous = macPreviousVersion(ctx.env);
    const pins =
      previous === null
        ? 0
        : await staffPinsOnRoot(ctx.env.DB, previous, EVIDENCE_ROOT, ctx.clock.now());
    if (pins > 0)
      return {
        ...base,
        state: 'degraded',
        detail: `${pins} staff PINs still on the previous root.`,
        data: { ...data, staffPinsOnPreviousRoot: pins },
      };
    return { ...base, state: 'verified', detail: null, data };
  } catch (error) {
    ctx.log.error('status.kek_unavailable', { code: 'KEK_UNAVAILABLE', error });
    return { ...base, state: 'failing', detail: 'No usable KEK secret.' };
  }
}

interface FailureCount {
  kind: string;
  n: number;
}

/** Terminal failures kept for review: outbox rows that gave up and webhook payloads that failed. */
export async function checkTerminalFailures(ctx: ServiceContext): Promise<Draft> {
  const base = { id: 'failures', kind: 'queue', label: 'Failed jobs' } as const;
  let rows: FailureCount[];
  try {
    rows = await all<FailureCount>(
      ctx.env.DB,
      `SELECT 'outbox_' || kind AS kind, count(*) AS n FROM outbox WHERE state = 'failed' GROUP BY kind
     UNION ALL
     SELECT 'webhook' AS kind, count(*) AS n FROM connection_webhook_retention WHERE state = 'failed'
     UNION ALL
     SELECT 'dropped_' || job_kind AS kind, count(*) AS n FROM dlq_outcomes WHERE dropped_at >= ? GROUP BY job_kind`,
      [ctx.clock.now() - DLQ_KEEP_MS],
    );
  } catch (error) {
    ctx.log.warn('status.probe_failed', { component: 'failures', code: 'PROBE_FAILED', error });
    return { ...base, state: 'failing', detail: 'Probe failed.' };
  }
  const data: Record<string, number> = { outbox_push: 0, outbox_email: 0, webhook: 0 };
  for (const row of rows) data[row.kind] = row.n;
  const total = Object.values(data).reduce((a, b) => a + b, 0);
  return {
    ...base,
    state: total > 0 ? 'degraded' : 'verified',
    detail: total > 0 ? `${total} retained: ${describe(data)}.` : null,
    data,
  };
}

const describe = (data: Record<string, number>) =>
  Object.entries(data)
    .filter(([, n]) => n > 0)
    .map(([kind, n]) => `${kind} ${n}`)
    .join(', ');
