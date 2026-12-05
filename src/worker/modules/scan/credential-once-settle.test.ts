import { afterEach, describe, expect, it, vi } from 'vitest';
import { all } from '../../platform/db.ts';
import {
  admin,
  consoleCall,
  create,
  env,
  setupScannerFixture,
} from './scanners-split-test-fixtures.ts';

setupScannerFixture();
afterEach(() => vi.restoreAllMocks());

const minted = async (action: string) =>
  (await all(env.DB, 'SELECT id FROM audit_log WHERE action = ?', [action])).length;

/** The batch that writes the audit row commits, then the call fails: a crash after the commit. */
function failAfterCommit(action: string) {
  const real = env.DB.batch.bind(env.DB);
  let armed = true;
  vi.spyOn(env.DB, 'batch').mockImplementation(async (statements) => {
    const before = await minted(action);
    const done = await real(statements);
    if (armed && (await minted(action)) > before) {
      armed = false;
      throw new Error('connection lost after commit');
    }
    return done;
  });
}

describe('a credential answer commits with its work', () => {
  it('a pairing code that committed and then failed replays on retry and never mints a second code', async () => {
    const { body } = await create({ name: 'Front door' });
    const before = await minted('scanner.pairing_create');
    const call = () =>
      consoleCall('POST', `/${body.id}/pairing`, undefined, {
        ...admin(),
        'idempotency-key': 'p-1',
      });
    failAfterCommit('scanner.pairing_create');
    expect((await call()).status).toBe(500);
    expect(await minted('scanner.pairing_create')).toBe(before + 1);
    const retry = await call();
    expect(retry.status).toBe(200);
    expect(retry.headers.get('idempotent-replayed')).toBe('true');
    expect(((await retry.json()) as { code: string | null }).code).toBeNull();
    expect(await minted('scanner.pairing_create')).toBe(before + 1);
  });

  it('a till token that committed and then failed replays on retry and never mints a second token', async () => {
    const { body } = await create({ kind: 'terminal', name: 'Till 1' });
    const before = await minted('scanner.token_replace');
    const call = () =>
      consoleCall('POST', `/${body.id}/token`, undefined, {
        ...admin(),
        'idempotency-key': 't-1',
      });
    failAfterCommit('scanner.token_replace');
    expect((await call()).status).toBe(500);
    expect(await minted('scanner.token_replace')).toBe(before + 1);
    const retry = await call();
    expect(retry.status).toBe(200);
    expect(retry.headers.get('idempotent-replayed')).toBe('true');
    expect(((await retry.json()) as { token: string | null }).token).toBeNull();
    expect(await minted('scanner.token_replace')).toBe(before + 1);
  });
});
