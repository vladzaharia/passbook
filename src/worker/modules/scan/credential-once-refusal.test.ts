import { afterEach, describe, expect, it, vi } from 'vitest';
import { all } from '../../platform/db.ts';
import { ConflictError } from '../../platform/errors.ts';
import {
  admin,
  codeOf,
  consoleCall,
  create,
  env,
  orgId,
  setupScannerFixture,
  templateId,
} from './scanners-split-test-fixtures.ts';

setupScannerFixture();
afterEach(() => vi.restoreAllMocks());

const minted = async (action: string) =>
  (await all(env.DB, 'SELECT id FROM audit_log WHERE action = ?', [action])).length;

const post = (name: string, key: string) =>
  consoleCall(
    'POST',
    '',
    {
      orgId,
      name,
      kind: 'device',
      accepts: { templateIds: [templateId] },
      timeZone: 'Europe/Berlin',
    },
    { ...admin(), 'idempotency-key': key },
  );

describe('a credential call keeps its claim once it committed', () => {
  it('a refusal after the commit does not let a retry mint a second scanner', async () => {
    const real = env.DB.batch.bind(env.DB);
    let created = false;
    let refused = false;
    vi.spyOn(env.DB, 'batch').mockImplementation(async (statements) => {
      // The batch after the scanner's own commit is the pairing's: it is refused.
      if (created && !refused) {
        refused = true;
        throw new ConflictError('The pairing was refused.', 'SCANNER_NAME_TAKEN');
      }
      const done = await real(statements);
      if ((await minted('scanner.create')) > 0) created = true;
      return done;
    });
    expect((await post('Front door', 'k-1')).status).toBe(409);
    expect(refused).toBe(true);
    expect(await minted('scanner.create')).toBe(1);
    const retry = await post('Front door', 'k-1');
    expect(retry.status).toBe(409);
    expect(await codeOf(retry)).toBe('IDEMPOTENCY_IN_PROGRESS');
    expect(await minted('scanner.create')).toBe(1);
  });

  it('a refusal that rolled back releases the key, so the same request runs on retry', async () => {
    const { body: taken } = await create({ name: 'Side door' });
    const refused = await post('Side door', 'k-2');
    expect(refused.status).toBe(409);
    const before = await minted('scanner.create');
    expect((await consoleCall('PATCH', `/${taken.id}`, { name: 'Renamed' })).status).toBe(200);
    const retry = await post('Side door', 'k-2');
    expect(retry.status).toBe(201);
    expect(retry.headers.get('idempotent-replayed')).toBeNull();
    expect(await minted('scanner.create')).toBe(before + 1);
  });
});
