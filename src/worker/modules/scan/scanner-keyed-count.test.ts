import { describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import {
  admin,
  clock,
  consoleCall,
  create,
  env,
  orgId,
  pairCall,
  setupScannerFixture,
} from './scanners-split-test-fixtures.ts';

setupScannerFixture();

let seq = 0;
/** An active tag the device keyed (a current supplier-written keying record naming it). */
async function keyedTag(scannerId: string) {
  const n = ++seq;
  const ref = n.toString(16).padStart(4, '0') + 'f'.repeat(60);
  const hint = ref.slice(0, 4).toUpperCase();
  const now = clock.now();
  await run(
    env.DB,
    `INSERT INTO nfc_tags (id, org_id, mode, tag_ref, system, hint, status, created_at)
     VALUES (?, ?, 'live', ?, 'uid', ?, 'active', ?)`,
    [`kc-${n}`, orgId, ref, hint, now],
  );
  await run(
    env.DB,
    `INSERT INTO nfc_tag_keying (id, org_id, mode, tag_ref, hint, tag_id, via, scanner_id, status, started_at,
       expires_at, keyed_at)
     VALUES (?, ?, 'live', ?, ?, ?, 'supplier', ?, 'keyed', ?, ?, ?)`,
    [`kck-${n}`, orgId, ref, hint, `kc-${n}`, scannerId, now, now + 1, now],
  );
}
async function pairNew() {
  const { body } = await create();
  const paired = await pairCall('', body.pairing?.code ?? '');
  expect(paired.status, await paired.clone().text()).toBe(200);
  return body.id as string;
}
const detailOf = async (action: string, id: string) =>
  JSON.parse(
    (
      await first<{ detail: string }>(
        env.DB,
        'SELECT detail FROM audit_log WHERE action = ? AND target_id = ?',
        [action, id],
      )
    )?.detail ?? '{}',
  );

describe('tags a device keyed, on revoke and replace', () => {
  it('revoke answers and audits the count, and a second revoke still answers it', async () => {
    const id = await pairNew();
    await keyedTag(id);
    await keyedTag(id);
    const res = await consoleCall('POST', `/${id}/revoke`);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(((await res.json()) as { keyedTags: number }).keyedTags).toBe(2);
    expect((await detailOf('scanner.revoke', id)).keyedTags).toBe(2);
    const again = await consoleCall('POST', `/${id}/revoke`);
    expect(((await again.json()) as { keyedTags: number }).keyedTags).toBe(2);
  });

  it('a device that keyed nothing counts 0', async () => {
    const id = await pairNew();
    const res = await consoleCall('POST', `/${id}/revoke`);
    expect(((await res.json()) as { keyedTags: number }).keyedTags).toBe(0);
  });

  it('replace audits the count of the replaced device', async () => {
    const old = await pairNew();
    await keyedTag(old);
    const fresh = await create();
    const mint = await consoleCall('POST', `/${fresh.body.id}/pairing`, { replaces: old }, admin());
    expect(mint.status).toBe(200);
    const minted = (await mint.json()) as { code: string; keyedTags?: number };
    expect(minted.keyedTags).toBe(1);
    const code = minted.code;
    const paired = await pairCall('', code);
    expect(paired.status, await paired.clone().text()).toBe(200);
    expect((await detailOf('scanner.replaced', old)).keyedTags).toBe(1);
  });

  it('a plain pairing code carries no count', async () => {
    const fresh = await create();
    expect(fresh.body.pairing?.keyedTags).toBeUndefined();
  });
});
