import { beforeAll, describe, expect, it } from 'vitest';
import { first } from '../../platform/db.ts';
import { type ImportHarness, setupImportHarness } from './import-test-fixtures.ts';
import { getPass } from './repo-read-pass.ts';
import { setBinding } from './repo-write-bind.ts';

let h: ImportHarness;
beforeAll(async () => {
  h = await setupImportHarness();
});

describe('bind audit', () => {
  it('writes no audit row when the binding write loses the race', async () => {
    const { kit } = h;
    const pass = (await getPass(kit.env.DB, (await kit.pass()).id)) as NonNullable<
      Awaited<ReturnType<typeof getPass>>
    >;
    const stale = { ...pass, version: pass.version - 1, linkGeneration: pass.linkGeneration + 7 };
    const rows = () =>
      first<{ n: number }>(
        kit.env.DB,
        "SELECT count(*) AS n FROM audit_log WHERE target_id = ? AND action = 'pass.unbind'",
        [pass.id],
      );
    const before = (await rows())?.n;
    let saved: boolean | undefined;
    try {
      saved = await setBinding(
        kit.ctx,
        stale,
        {
          connectionId: null,
          externalRef: null,
          fieldSources: {},
          generation: null,
          connectionMode: null,
        },
        h.keyAuthority,
        {
          orgId: pass.orgId,
          actorType: 'api_key',
          actorId: h.keyId,
          action: 'pass.unbind',
          targetType: 'pass',
          targetId: pass.id,
        },
      );
    } catch {
      // A lost fence may surface as a refusal; either way nothing is written.
    }
    expect(saved).not.toBe(true);
    expect((await rows())?.n).toBe(before);
  });
});
