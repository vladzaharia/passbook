import { beforeAll, describe, expect, it } from 'vitest';
import { guestCodeOf } from '../../../../test/helpers/guest-code.ts';
import { all, first, run } from '../../platform/db.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { EXPORT_ENTITIES, exportPage } from '../org-lifecycle/repo-export.ts';
import { GUEST_CODE_SENTINEL } from '../passes/guest-code-seal.ts';
import { publishPass } from '../passes/publish.ts';
import { ACCESS } from '../scan/access-test-fixtures.ts';
import { CHECK_IN } from '../scan/act-test-fixtures.ts';
import { type ScanKit, setupScanKit, startScanCredentialTransfer } from '../scan/test-kit.ts';
import { guestCodeDigest, withGuestCode } from './guest-code.ts';
import { passIdOfGuestCode } from './repo-guest-codes.ts';

let kit: ScanKit;
let tpl: string;
beforeAll(async () => {
  kit = await setupScanKit();
  tpl = await kit.scanTemplate('Guest card', {
    actions: [CHECK_IN],
    access: ACCESS,
    roles: { guestCode: 'memberNo' },
  });
}, 30_000);

const digestOf = (code: string) => guestCodeDigest(kit.env, kit.org.id, 'live', code);
const codeOf = (id: string) => guestCodeOf(kit.env, { id, orgId: kit.org.id });
const opens = (code: string) =>
  digestOf(code).then((d) => passIdOfGuestCode(kit.env.DB, kit.org.id, 'live', d, 0));
const write = (passId: string, mutate: Parameters<typeof publishPass>[1]['mutate']) =>
  publishPass(jobCtxOf(kit), {
    passId,
    orgScope: kit.org.id,
    cause: 'api',
    actor: { type: 'system', id: null },
    dispatch: false,
    ...(mutate ? { mutate } : {}),
  });

describe('lookup needs the stored seal', () => {
  it('finds nothing for a digest the seal does not name', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    const code = await codeOf(pass.id);
    expect(await opens(code)).toBe(pass.id);
    await run(kit.env.DB, 'UPDATE pass_guest_code_seals SET code_digest = ? WHERE pass_id = ?', [
      'other',
      pass.id,
    ]);
    expect(await opens(code)).toBeNull();
  });
});

describe('a credential transfer', () => {
  it('moves the pass to a new guest code and retires the old one', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    const old = await codeOf(pass.id);
    const started = await startScanCredentialTransfer(kit, pass.id);
    expect(started).toBeTruthy();
    const next = await codeOf(pass.id);
    expect(next).not.toBe(old);
    expect(await opens(old)).toBeNull();
    expect(await opens(next)).toBe(pass.id);
  });
});

describe('the guest field belongs to the server', () => {
  it('refuses another value from a write path', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    await expect(
      write(pass.id, (c) => ({ personalization: { ...c.personalization, memberNo: 'FROMCSV' } })),
    ).rejects.toMatchObject({ code: 'GUEST_CODE_RESERVED' });
  });

  it('refuses the mark on a pass that holds no seal', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'gold' });
    await expect(
      write(pass.id, (c) => ({
        personalization: { ...c.personalization, memberNo: GUEST_CODE_SENTINEL },
      })),
    ).rejects.toMatchObject({ code: 'GUEST_CODE_RESERVED' });
  });

  it('refuses a value or the mark on create', async () => {
    const template = await kit.registry.resolve(tpl);
    for (const memberNo of ['CHOSEN', GUEST_CODE_SENTINEL]) {
      await expect(
        withGuestCode(
          createServiceContext(kit.env),
          { orgId: kit.org.id, mode: 'live' },
          'create-refused',
          template.manifest,
          { plan: 'guest', memberNo },
        ),
      ).rejects.toMatchObject({ code: 'GUEST_CODE_RESERVED' });
    }
  });
});

describe('no side table holds a code', () => {
  it('revisions, moves and connection ops carry none', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    const seen = [await codeOf(pass.id)];
    await write(pass.id, (c) => ({
      personalization: { ...c.personalization, memberName: 'Renamed' },
    }));
    await startScanCredentialTransfer(kit, pass.id);
    seen.push(await codeOf(pass.id));
    await startScanCredentialTransfer(kit, pass.id);
    seen.push(await codeOf(pass.id));
    const dump = JSON.stringify([
      await all(kit.env.DB, 'SELECT * FROM revisions WHERE pass_id = ?', [pass.id]),
      await all(kit.env.DB, 'SELECT * FROM pass_moves WHERE old_pass_id = ? OR new_pass_id = ?', [
        pass.id,
        pass.id,
      ]),
      await all(kit.env.DB, 'SELECT * FROM connection_ops WHERE pass_id = ?', [pass.id]),
    ]);
    for (const code of seen) expect(dump).not.toContain(code);
  });
});

describe('the org export', () => {
  it('blanks the mark', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    const row = await first<{ personalization: string }>(
      kit.env.DB,
      'SELECT personalization FROM passes WHERE id = ?',
      [pass.id],
    );
    expect(row?.personalization).toContain(GUEST_CODE_SENTINEL);
    const entity = EXPORT_ENTITIES.find((e) => e.name === 'passes');
    if (!entity) throw new Error('no passes entity');
    const page = await exportPage(kit.env.DB, entity, kit.org.id, 0, 1000);
    const text = JSON.stringify(page);
    expect(text).toContain(pass.id);
    expect(text).not.toContain(GUEST_CODE_SENTINEL);
  });
});
