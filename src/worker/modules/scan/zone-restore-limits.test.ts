import { beforeAll, describe, expect, it } from 'vitest';
import { makeSession, refusedWhen, setLimit } from '../../../../test/helpers/index.ts';
import { first } from '../../platform/db.ts';
import { createSessionStore } from '../auth/sessions.ts';
import { type TenantPassWrite, tenantAuthorityOf } from '../passes/http.ts';
import { type ScanKit, setupScanKit } from './test-kit.ts';
import { archiveZone, createZone } from './zones.ts';

let kit: ScanKit;
let authority: TenantPassWrite;

beforeAll(async () => {
  kit = await setupScanKit();
  const fixture = await makeSession(kit.fx, { userId: 'admin-1', roles: ['admin'] });
  const auth = await createSessionStore(kit.env, kit.clock).resolve(fixture.cookieValue);
  if (!auth) throw new Error('Missing admin session.');
  authority = await tenantAuthorityOf(kit.ctx, auth, kit.org.id, 'scanning:manage');
});

const zone = (key: string, parentId?: string) =>
  createZone(
    kit.ctx,
    'admin-1',
    { orgId: kit.org.id, key, name: key, ...(parentId ? { parentId } : {}) } as never,
    authority as never,
    'live',
  );
const open = async () =>
  (
    await first<{ n: number }>(
      kit.env.DB,
      'SELECT COUNT(*) AS n FROM scan_zones WHERE org_id = ? AND archived_at IS NULL',
      [kit.org.id],
    )
  )?.n ?? 0;
const archived = (id: string, value: boolean) =>
  archiveZone(kit.ctx, 'admin-1', kit.org.id, id, value, authority as never, 'live');

describe('restoring a zone subtree', () => {
  it('needs a slot for every zone in the tree and reports what is held', async () => {
    const parent = await zone('restore-root');
    await zone('restore-leaf-1', parent.id);
    await zone('restore-leaf-2', parent.id);
    await archived(parent.id, true);
    const held = await open();
    await setLimit(kit.env.DB, kit.org.id, 'scanning.zones', held + 2);
    const refused = await refusedWhen(() => archived(parent.id, false));
    expect(refused).toMatchObject({
      status: 403,
      code: 'FEATURE_LIMIT_REACHED',
      feature: 'scanning.zones',
      limit: held + 2,
      used: held,
    });
    expect(await open()).toBe(held);
    await setLimit(kit.env.DB, kit.org.id, 'scanning.zones', held + 3);
    expect(await refusedWhen(() => archived(parent.id, false))).toBeNull();
    expect(await open()).toBe(held + 3);
  });
});
