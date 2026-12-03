import { fakeAuth, makeScanStaff, makeUser } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { all, first, run } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { type BadgeKit, badgeKit } from './badge-storage-test-fixtures.ts';
import { grantScanMembership, ORIGIN } from './test-kit.ts';

export interface Linked {
  id: string;
  setupCode: string | null;
  setupExpiresAt: number | null;
}

/** The link, new-code and reset routes over a real app, with the mail binding and the console captured. */
export async function neverKit() {
  const b: BadgeKit = await badgeKit();
  const mail: string[] = [];
  Object.assign(b.kit.env, {
    EMAIL: {
      send: async (m: unknown) => {
        mail.push(JSON.stringify(m));
        return { messageId: `m-${mail.length}` };
      },
    } as unknown as AppEnv['EMAIL'],
  });
  const fake = fakeAuth(ORIGIN);
  fake.bindSessions(b.db, b.kit.clock);
  const app = createApp({ stores: fake.stores, clock: b.kit.clock });
  const staffId = (await makeScanStaff(b.kit.fx, { orgId: b.kit.org.id, role: 'manager' })).id;
  const adminId = (await makeUser(b.kit.fx, { primaryEmail: `boss-${b.kit.org.id}@org.test` })).id;
  await grantScanMembership(b.kit.fx, b.kit.org.id, adminId);

  const now = () => b.kit.clock.now();
  const call = (
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ) =>
    app.request(
      `${ORIGIN}/api/v1/scan-staff/${staffId}/${path}${path.includes('?') ? '&' : '?'}orgId=${b.kit.org.id}`,
      {
        method,
        headers: {
          ...fake.session({ userId: adminId, roles: ['user'], authTime: now() }),
          ...headers,
          'content-type': 'application/json',
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
      b.kit.env,
    );
  let seq = 0;
  const link = async (headers: Record<string, string> = {}, holderEmail?: string) => {
    seq += 1;
    const passId = (await b.pass({ holderEmail: holderEmail ?? `holder${seq}@org.test` })).id;
    const res = await call('POST', 'badges', { passId, acceptedTags: [] }, headers);
    return { res, passId, body: (await res.json()) as Linked };
  };
  const newCode = (id: string, headers: Record<string, string> = {}) =>
    call('POST', `badges/${id}/setup-code`, undefined, headers);
  const reset = (body: unknown = {}, headers: Record<string, string> = {}) =>
    call('POST', 'badge-pin/reset', body, headers);
  const setPin = (hash: string | null) =>
    run(
      b.db,
      'UPDATE scan_staff SET badge_pin_hash = ?, badge_pin_set_at = ?, badge_pin_mac_version = 1, updated_at = ? WHERE id = ?',
      [hash, now(), now(), staffId],
    );
  const codeRow = (id: string) =>
    first<{ hash: string | null; issued: number | null }>(
      b.db,
      'SELECT setup_code_hash AS hash, setup_issued_at AS issued FROM scan_staff_badges WHERE id = ?',
      [id],
    );
  const dump = async (table: string) => JSON.stringify(await all(b.db, `SELECT * FROM ${table}`));
  return {
    b,
    fake,
    app,
    mail,
    staffId,
    adminId,
    now,
    call,
    link,
    newCode,
    reset,
    setPin,
    codeRow,
    dump,
  };
}

export type NeverKit = Awaited<ReturnType<typeof neverKit>>;

/** The code without its dash, as it is stored, normalised and searched for. */
export const bare = (code: string | null | undefined): string => (code ?? '').replace('-', '');
