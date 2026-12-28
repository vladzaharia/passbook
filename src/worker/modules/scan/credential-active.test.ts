import { expect, it } from 'vitest';
import { keysetFixture } from '../nfc/keysets-test-fixtures.ts';
import { approveAppleRelease } from '../passes/apple-release-test-fixtures.ts';
import { stageVersion } from './action-template-read-race-test-fixtures.ts';
import { syncBatch } from './batch.ts';
import { credentialFixture, queuedRead } from './credential-roster-test-fixtures.ts';
import { rosterFor } from './roster.ts';

it.each([false, true])(
  'applies the active check-in policy to compact Basic with standalone=%s',
  async (standalone) => {
    const f = await keysetFixture();
    const a = await credentialFixture(f, standalone);
    const {
      actor,
      ctx,
      pass: { templateId },
    } = a;
    const kit = { ...f.kit, org: { ...f.kit.org, id: actor.orgId } };
    const download = await a.refresh();
    if (!download) throw new Error('Missing initial roster.');
    const queue = await queuedRead(a, download);
    for (const [index, change] of [{ minRole: 'manager' }, { id: 'new_entry' }].entries()) {
      const version = `v${index + 2}`;
      await stageVersion(kit, templateId, version, (manifest) => {
        const action = manifest.scan?.actions?.[0];
        if (!action) throw new Error('Missing check-in.');
        Object.assign(action, change);
      });
      await approveAppleRelease(kit, { templateId, version, mode: 'test' });
      const page = await rosterFor(ctx, actor, null, null);
      expect(page.entries).toEqual(expect.any(Array));
      if (standalone) expect(page.credentialDownload).toBeUndefined();
      else expect(page.credentialDownload?.roster.manifest.count).toBe(0);
      const result = await syncBatch(ctx, actor, await queue(index + 1));
      expect(result.items[0]?.tag?.disposition).toBe('rejected');
    }
  },
);
