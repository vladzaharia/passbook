import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { AcceptedCodeKind } from '../../../shared/contracts/accepted-codes.ts';
import { run } from '../../platform/db.ts';
import { clearSettingsCache } from '../settings/service.ts';
import { type TagScanFixture, tagScanFixture } from './tags-scan-test-fixtures.ts';
import { key } from './test-kit.ts';

const CHECK_IN = { id: 'check_in', label: 'Check in', kind: 'check_in' } as const;
let f: TagScanFixture;
beforeAll(async () => {
  f = await tagScanFixture();
});

const putOrg = async (kinds: AcceptedCodeKind[] | null) => {
  await run(f.kit.env.DB, "DELETE FROM settings WHERE scope = ? AND key = 'scan.acceptedCodes'", [
    `org:${f.kit.org.id}`,
  ]);
  if (kinds)
    await run(
      f.kit.env.DB,
      "INSERT INTO settings (scope, key, value, updated_by, updated_at) VALUES (?, 'scan.acceptedCodes', ?, 'test', 1)",
      [`org:${f.kit.org.id}`, JSON.stringify(kinds)],
    );
  clearSettingsCache(f.kit.env.DB);
};
afterEach(() => putOrg(null));

const tap = (headers: Record<string, string>, path: '/resolve' | '/actions', tag: unknown) =>
  f.kit
    .post(headers, path, {
      idempotencyKey: key(),
      input: { tag, method: 'nfc' },
      clientTs: f.kit.clock.now(),
      ...(path === '/actions' ? { actionId: 'auto' } : {}),
    })
    .then((r) => r.json() as Promise<Record<string, unknown>>);

/** A pass of this template with a Basic tag bound by an open desk. */
async function bound(template: string) {
  const opener = await f.desk({ templateIds: [template] });
  const { card } = await f.pass({ template });
  const tag = f.read();
  expect((await f.bind(opener, { card, tag })).status).toBe(200);
  return tag;
}

describe('NFC kinds at the door (D4)', () => {
  it('takes a Basic tag on the template set alone, whatever the org default says', async () => {
    await putOrg(['live']);
    const t = await f.kit.scanTemplate('Basic only', {
      actions: [CHECK_IN],
      acceptedCodes: ['basic-nfc'],
    });
    const tag = await bound(t);
    const s = await f.desk({ templateIds: [t] });
    expect(await tap(s.headers, '/resolve', tag)).toMatchObject({ kind: 'ready' });
    expect(await tap(s.headers, '/actions', tag)).toMatchObject({ kind: 'ok' });
  });

  it('refuses a Basic tag at a door that holds only the Secure kind', async () => {
    const tag = await bound(f.tpl);
    const s = await f.desk({ settings: { checkIn: { acceptedCodes: ['secure-nfc'] } } });
    const refused = { kind: 'refused', reason: 'tag_not_allowed' };
    expect(await tap(s.headers, '/resolve', tag)).toMatchObject(refused);
    expect(await tap(s.headers, '/actions', tag)).toMatchObject(refused);
  });

  it('refuses a Basic tag when the door set and the template set share no kind', async () => {
    const t = await f.kit.scanTemplate('Secure template', {
      actions: [CHECK_IN],
      acceptedCodes: ['secure-nfc', 'live'],
    });
    const { card } = await f.pass({ template: t });
    const s = await f.desk({
      templateIds: [t],
      settings: { checkIn: { acceptedCodes: ['basic-nfc'] } },
    });
    const preview = await f.bind(s, { card, preview: true });
    expect(preview.status).toBeGreaterThanOrEqual(400);
  });

  it('refuses a Basic tag when the org default leaves it out and neither side holds a set', async () => {
    const tag = await bound(f.tpl);
    await putOrg(['live', 'secure-nfc']);
    const s = await f.desk();
    expect(await tap(s.headers, '/actions', tag)).toMatchObject({
      kind: 'refused',
      reason: 'tag_not_allowed',
    });
  });
});
