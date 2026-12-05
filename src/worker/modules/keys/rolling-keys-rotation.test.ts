import { describe, expect, it } from 'vitest';
import {
  fixtures,
  makeEnv,
  makeOrg,
  makePass,
  makeTemplate,
} from '../../../../test/helpers/index.ts';
import { loadKekRing } from '../../platform/crypto.ts';
import { all, first, run } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { createLogger } from '../../platform/log.ts';
import { createJobContext } from '../../platform/service-context.ts';
import { readSystemValue } from '../settings/repo.ts';
import { seedRolling } from './repo-rotation-rolling-test-fixtures.ts';
import { resealEnvelopes } from './reseal.ts';
import { RESEAL_CURSOR, RESEAL_DONE } from './reseal-request.ts';
import { CURSOR, DONE, rewrapEnvelopes } from './rewrap.ts';

const kek = (byte: number) => btoa(String.fromCharCode(...new Uint8Array(32).fill(byte)));
const jobOf = (env: AppEnv, f: ReturnType<typeof fixtures>) =>
  createJobContext(env, 'test', { clock: f.clock, log: createLogger({}, { sink: () => {} }) });

async function setup() {
  const base = await makeEnv({ KEK_V1: kek(1) });
  const f = fixtures(base);
  await run(base.DB, "DELETE FROM settings WHERE scope = 'system' AND key IN (?, ?, ?, ?)", [
    RESEAL_CURSOR,
    RESEAL_DONE,
    CURSOR,
    DONE,
  ]);
  const org = await makeOrg(f);
  const { resolved: template, registry } = makeTemplate();
  const pass = await makePass(f, { orgId: org.id, template, registry });
  await seedRolling(base.DB, await loadKekRing(base), pass.id, org.id, 1);
  await run(
    base.DB,
    "INSERT INTO pass_rolling_marks (pass_id, channel, step) VALUES (?, 'G', 41), (?, 'A', 7)",
    [pass.id, pass.id],
  );
  return { base, f, pass };
}

const marks = (db: D1Database, passId: string) =>
  all(db, 'SELECT channel, step FROM pass_rolling_marks WHERE pass_id = ? ORDER BY channel', [
    passId,
  ]);
const row = (db: D1Database, passId: string) =>
  first<{ kek_version: number; handle_ref: string; ciphertext: ArrayBuffer }>(
    db,
    'SELECT kek_version, handle_ref, ciphertext FROM pass_rolling WHERE pass_id = ?',
    [passId],
  );
const hex = (b: ArrayBuffer | undefined) => Buffer.from(new Uint8Array(b ?? [])).toString('hex');

describe('rolling seeds under key rotation', () => {
  it('keeps the replay marks through the real reseal (new ciphertext, same seed)', async () => {
    const kit = await setup();
    const before = await row(kit.base.DB, kit.pass.id);
    const env = { ...kit.base, KEK_V2: kek(2), KEK_RESEAL: '2' } as AppEnv;
    for (let i = 0; i < 80 && !(await readSystemValue(env.DB, RESEAL_DONE)); i++)
      await resealEnvelopes(jobOf(env, kit.f));
    const after = await row(kit.base.DB, kit.pass.id);
    expect(after?.kek_version).toBe(2);
    expect(hex(after?.ciphertext)).not.toBe(hex(before?.ciphertext));
    expect(after?.handle_ref).toBe(before?.handle_ref);
    expect(await marks(kit.base.DB, kit.pass.id)).toHaveLength(2);
  });

  it('keeps the replay marks through the real rewrap', async () => {
    const kit = await setup();
    const env = { ...kit.base, KEK_V2: kek(2) } as AppEnv;
    for (let i = 0; i < 60 && !(await readSystemValue(env.DB, DONE)); i++)
      await rewrapEnvelopes(jobOf(env, kit.f));
    expect((await row(kit.base.DB, kit.pass.id))?.kek_version).toBe(2);
    expect(await marks(kit.base.DB, kit.pass.id)).toHaveLength(2);
  });

  it('clears the marks when the handle changes (a new seed)', async () => {
    const kit = await setup();
    await run(kit.base.DB, "UPDATE pass_rolling SET handle_ref = 'h1:other' WHERE pass_id = ?", [
      kit.pass.id,
    ]);
    expect(await marks(kit.base.DB, kit.pass.id)).toHaveLength(0);
  });
});
