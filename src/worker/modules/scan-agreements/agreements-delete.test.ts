import { beforeAll, describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { scanningSessionsFixture } from '../scan/scanning-sessions-test-fixtures.ts';

const fixture = scanningSessionsFixture();
const db = () => fixture.kit.env.DB;
beforeAll(() => fixture.setup());

async function published(published: boolean) {
  const { kit } = fixture;
  const [agreement, version] = [kit.fx.ids.id(), kit.fx.ids.id()];
  await run(
    db(),
    "INSERT INTO scan_agreements (id, org_id, mode, kind, title, created_at, updated_at) VALUES (?, ?, 'live', 'waiver', 'W', 1, 1)",
    [agreement, kit.org.id],
  );
  await run(
    db(),
    "INSERT INTO scan_agreement_versions (id, agreement_id, org_id, mode, version, title, body, created_at, published_at) VALUES (?, ?, ?, 'live', 1, 'T', 'b', 1, ?)",
    [version, agreement, kit.org.id, published ? 1 : null],
  );
  return { agreement, version };
}
const versions = async (agreement: string) =>
  (
    await first<{ n: number }>(
      db(),
      'SELECT count(*) AS n FROM scan_agreement_versions WHERE agreement_id = ?',
      [agreement],
    )
  )?.n;

describe('agreements: deleting versions', () => {
  it('refuses a direct delete of a published version', async () => {
    const { agreement, version } = await published(true);
    await expect(
      run(db(), 'DELETE FROM scan_agreement_versions WHERE id = ?', [version]),
    ).rejects.toThrow(/agreement_version_published/);
    expect(await versions(agreement)).toBe(1);
  });

  it('allows a direct delete of a draft', async () => {
    const { agreement, version } = await published(false);
    await run(db(), 'DELETE FROM scan_agreement_versions WHERE id = ?', [version]);
    expect(await versions(agreement)).toBe(0);
  });

  it('lets deleting the agreement remove its published versions', async () => {
    const { agreement } = await published(true);
    await run(db(), 'DELETE FROM scan_agreements WHERE id = ?', [agreement]);
    expect(await versions(agreement)).toBe(0);
  });
});
