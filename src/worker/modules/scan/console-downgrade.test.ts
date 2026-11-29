import { beforeAll, describe, expect, it } from 'vitest';
import { makeScanStaff, setLimit } from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { act, kit, out, setupActionFixture } from './act-test-fixtures.ts';
import { signIn } from './overrides-test-fixtures.ts';
import { codeOf } from './test-kit.ts';

beforeAll(setupActionFixture);

const ADD = {
  id: 'add',
  label: 'Add',
  kind: 'add',
  input: 'balance',
  repeat: 'always',
  amount: 1,
} as const;

describe('a plan downgrade keeps what is paired', () => {
  it('a paired desk scanner and its staff PIN keep working after the caps drop to zero', async () => {
    const t = await kit.scanTemplate('Downgrade', { actions: [ADD] });
    const s = await kit.scanner({
      templateIds: [t],
      settings: { approvals: 'desk', staffSignIn: true, deskActions: true },
    });
    const boss = await makeScanStaff(kit.fx, { orgId: kit.org.id, role: 'manager', pin: '246802' });
    await signIn(s.id, boss.id);
    await setLimit(kit.env.DB, kit.org.id, 'scanning.staff', 0);
    await setLimit(kit.env.DB, kit.org.id, 'scanning.devices', 0);
    await run(
      kit.env.DB,
      `INSERT OR REPLACE INTO org_entitlement_overrides (org_id, key, value, updated_at) VALUES (?, 'scanning.desk', '0', 1)`,
      [kit.org.id],
    );
    const pass = await kit.scanPass(t, { balance: 0 });
    const res = await act(s.headers, codeOf(pass), {
      actionId: 'add',
      approval: { staffId: boss.id, pin: '246802' },
    });
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await out(res)).kind).toBe('ok');
  });
});
