import { beforeAll, describe, expect, it } from 'vitest';
import { kit } from './act-test-fixtures.ts';
import { setupActionFixture } from './help-raise-test-fixtures.ts';
import { scannerSnapshot } from './live-snapshot-schemas.ts';
import { getScanner } from './repo-device.ts';

beforeAll(setupActionFixture);

describe('scannerSnapshot', () => {
  it('accepts every field of a ScannerRow the repo mapper builds', async () => {
    const source = await kit.scanner({ templateIds: [] });
    const row = await getScanner(kit.env.DB, source.id);
    expect(row).not.toBeNull();
    const parsed = scannerSnapshot.safeParse({ ...row, csrfSecret: null });
    expect(parsed.error?.issues).toBeUndefined();
  });
});
