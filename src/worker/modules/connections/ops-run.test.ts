import { beforeEach, describe, expect, it } from 'vitest';
import { ConnectorError } from '../../connectors/types.ts';
import { all } from '../../platform/db.ts';
import { runOps } from './ops.ts';
import { installWriter, outboundConnection, resetOps, seedOps } from './ops-test-fixtures.ts';
import { type Kit, makeKit } from './test-kit.ts';

let kit: Kit;
beforeEach(async () => {
  kit = await makeKit();
  await resetOps(kit);
});

describe('outbound run totals', () => {
  it('settles sent, failed and dead-lettered counts on the run row', async () => {
    const upstream = installWriter();
    const conn = await outboundConnection(kit, 0);
    await seedOps(kit, conn.id, 5);
    let n = 0;
    upstream.gate = async () => {
      n += 1;
      upstream.failure =
        n === 4
          ? new ConnectorError('UPSTREAM')
          : n === 5
            ? new ConnectorError('INVALID_PAYLOAD', { permanent: true })
            : null;
    };
    await runOps(kit.sctx);
    const runs = await all<{
      ops_sent: number;
      ops_failed: number;
      ops_dead: number;
      outcome: string;
      finished_at: number | null;
    }>(
      kit.env.DB,
      'SELECT ops_sent, ops_failed, ops_dead, outcome, finished_at FROM connection_runs WHERE connection_id = ?',
      [conn.id],
    );
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ ops_sent: 3, ops_failed: 1, ops_dead: 1, outcome: 'error' });
    expect(runs[0]?.finished_at).not.toBeNull();
  });
});
