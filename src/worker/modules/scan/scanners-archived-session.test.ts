import { describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { consoleCall, create, env, setupScannerFixture } from './scanners-split-test-fixtures.ts';

setupScannerFixture();

const archive = async (id: string) => {
  await env.DB.prepare("UPDATE scanning_sessions SET status = 'ended' WHERE id = ?").bind(id).run();
  await env.DB.prepare('UPDATE scanning_sessions SET archived_at = 1 WHERE id = ?').bind(id).run();
};

describe('a scanner on an archived legacy session', () => {
  it('cannot be edited', async () => {
    const { body } = await create({ name: 'Door', kind: 'device' });
    await archive(body.id);
    const res = await consoleCall('PATCH', `/${body.id}`, { name: 'Renamed' });
    await expectProblem(res, 409, 'SCANNING_SESSION_ARCHIVED');
  });

  it('keeps a revoked scanner revoked on restore', async () => {
    const { body } = await create({ name: 'Door', kind: 'device' });
    expect((await consoleCall('POST', `/${body.id}/revoke`)).status).toBe(200);
    await archive(body.id);
    const res = await consoleCall('POST', `/${body.id}/pairing?restore=true`);
    await expectProblem(res, 409, 'SCANNING_SESSION_ARCHIVED');
  });

  it('restores a revoked till token when its session is live', async () => {
    const { body } = await create({ name: 'Till', kind: 'terminal' });
    expect((await consoleCall('POST', `/${body.id}/revoke`)).status).toBe(200);
    expect((await consoleCall('POST', `/${body.id}/token?restore=true`)).status).toBe(200);
  });
});
