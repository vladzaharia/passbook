import { beforeAll, describe, expect, it } from 'vitest';
import { first } from '../../platform/db.ts';
import { EXPORT_ENTITIES, exportPage } from '../org-lifecycle/repo-export.ts';
import { getPass } from '../passes/repo-read-pass.ts';
import { holderViewJson } from '../passes/rolling-holder.ts';
import { GUEST_CODE_SENTINEL } from '../passes/scan-code-at-rest.ts';
import { readStoredPassJson } from '../passes/stored-pass-json.ts';
import { guestTextOfPass } from '../quad-codes/guest-text.ts';
import { ACCESS } from '../scan/access-test-fixtures.ts';
import { CHECK_IN } from '../scan/act-test-fixtures.ts';
import { type ScanKit, setupScanKit } from '../scan/test-kit.ts';

let kit: ScanKit;
let tpl: string;
beforeAll(async () => {
  kit = await setupScanKit();
  tpl = await kit.scanTemplate(
    'Guest card',
    { actions: [CHECK_IN], access: ACCESS, roles: { guestCode: 'memberNo' } },
    {
      passStyle: {
        generic: {
          primaryFields: [{ key: 'name', label: 'Member', value: '' }],
          secondaryFields: [{ key: 'code', label: 'Code', value: '' }],
        },
      },
      bindings: [{ to: { field: 'code' }, value: '{{memberNo}}' }],
    },
  );
}, 30_000);

describe('guest code in exports', () => {
  it('writes an empty value, never the sentinel or the code', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    const code = (await guestTextOfPass(kit.ctx, pass)) as string;
    const entity = EXPORT_ENTITIES.find((e) => e.name === 'passes');
    if (!entity) throw new Error('Missing passes entity');
    const page = await exportPage(kit.env.DB, entity, pass.orgId, 0, 500);
    const text = JSON.stringify(page.rows);
    expect(text).toContain(pass.id);
    expect(text).not.toContain(GUEST_CODE_SENTINEL);
    expect(text).not.toContain(code);
    const row = page.rows.find((r) => r.id === pass.id);
    expect(JSON.parse(row?.personalization as string).memberNo).toBe('');
  });
});

describe('guest code in the rolling holder view', () => {
  async function stored(passId: string) {
    const row = await first<{ pass_json: string }>(
      kit.env.DB,
      'SELECT pass_json FROM pass_versions WHERE pass_id = ? ORDER BY version DESC LIMIT 1',
      [passId],
    );
    return readStoredPassJson(row?.pass_json ?? null);
  }

  it('derives the guest code like the static view when the barcode is shown', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    const code = (await guestTextOfPass(kit.ctx, pass)) as string;
    const live = (await getPass(kit.env.DB, pass.id)) as NonNullable<
      Awaited<ReturnType<typeof getPass>>
    >;
    const json = await stored(pass.id);
    expect(JSON.stringify(json)).toContain(GUEST_CODE_SENTINEL);
    const view = JSON.stringify(await holderViewJson(kit.ctx, live, json, true));
    expect(view).toContain(code);
    expect(view).not.toContain(GUEST_CODE_SENTINEL);
  });

  it('shows neither the code nor the sentinel where the barcode is hidden', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    const code = (await guestTextOfPass(kit.ctx, pass)) as string;
    const live = (await getPass(kit.env.DB, pass.id)) as NonNullable<
      Awaited<ReturnType<typeof getPass>>
    >;
    const json = await stored(pass.id);
    for (const rolling of [true, false]) {
      const view = JSON.stringify(
        await holderViewJson(kit.ctx, live, json, rolling, undefined, true),
      );
      expect(view).not.toContain(code);
      expect(view).not.toContain(GUEST_CODE_SENTINEL);
    }
  });
});
