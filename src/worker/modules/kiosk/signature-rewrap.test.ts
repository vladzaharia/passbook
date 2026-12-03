import { describe, expect, it } from 'vitest';
import {
  fixtures,
  makeEnv,
  makeOrg,
  makePass,
  makeTemplate,
} from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { createJobContext } from '../../platform/service-context.ts';
import { retireProblems } from '../keys/retire.ts';
import { CURSOR, DONE, rewrapEnvelopes } from '../keys/rewrap.ts';
import { readSystemValue } from '../settings/repo.ts';
import { getSignature } from './signature-store.ts';
import { insertSignedAcceptance, PNG } from './signature-test-fixtures.ts';

const kek = (byte: number) => btoa(String.fromCharCode(...new Uint8Array(32).fill(byte)));

async function setup() {
  const base = await makeEnv({ KEK_V1: kek(1) });
  const f = fixtures(base);
  await run(base.DB, "DELETE FROM settings WHERE scope = 'system' AND key IN (?, ?)", [
    CURSOR,
    DONE,
  ]);
  const org = await makeOrg(f);
  const { resolved: template, registry } = makeTemplate();
  const pass = await makePass(f, { orgId: org.id, template, registry });
  const [agreement, version, id] = [f.ids.id(), f.ids.id(), f.ids.id()];
  await run(
    base.DB,
    "INSERT INTO scan_agreements (id, org_id, mode, kind, title, created_at, updated_at) VALUES (?, ?, 'live', 'waiver', 'W', 1, 1)",
    [agreement, org.id],
  );
  await run(
    base.DB,
    "INSERT INTO scan_agreement_versions (id, agreement_id, org_id, mode, version, title, body, created_at, published_at) VALUES (?, ?, ?, 'live', 1, 'W', 'b', 1, 1)",
    [version, agreement, org.id],
  );
  const ctxOf = (env: AppEnv) => createJobContext(env, 'sig-rewrap', { clock: f.clock });
  await insertSignedAcceptance(ctxOf(base), {
    id,
    orgId: org.id,
    passId: pass.id,
    versionId: version,
    acceptedAt: 5,
  });
  const v2 = { ...base, KEK_V2: kek(2) } as AppEnv;
  return { f, org, id, base, v2, ctxOf };
}

async function untilDone(t: Awaited<ReturnType<typeof setup>>) {
  for (let i = 0; i < 40; i++) {
    await rewrapEnvelopes(t.ctxOf(t.v2));
    const done = await readSystemValue(t.base.DB, DONE);
    if (done)
      return done as { unreadable: number; remaining: Record<string, number>; stamp: string };
  }
  throw new Error('the rewrap did not finish');
}

const row = (t: Awaited<ReturnType<typeof setup>>) =>
  first<{ kek_version: number }>(
    t.base.DB,
    'SELECT kek_version FROM scan_agreement_acceptances WHERE id = ?',
    [t.id],
  );
const input = (done: Awaited<ReturnType<typeof untilDone>>, now: number) => ({
  n: 1,
  kek: [1, 2],
  macRoot: [1, 2],
  done: { ...done, startedAt: 0 },
  rootVerified: true,
  now,
});

describe('signature key rotation', () => {
  it('a rewrap moves the signature to the new KEK and it stays readable without the old one', async () => {
    const t = await setup();
    expect((await row(t))?.kek_version).toBe(1);
    const done = await untilDone(t);
    expect((await row(t))?.kek_version).toBe(2);
    expect(done.remaining['1'] ?? 0).toBe(0);
    // KEK_V1 is gone: only the moved wrapped key can open the object.
    const only2 = { ...t.base, KEK_V1: undefined, KEK_V2: kek(2) } as unknown as AppEnv;
    const stored = await first<{
      wrapped_dek: ArrayBuffer;
      iv: ArrayBuffer;
      signature_object: string;
    }>(
      t.base.DB,
      'SELECT wrapped_dek, iv, signature_object FROM scan_agreement_acceptances WHERE id = ?',
      [t.id],
    );
    const png = await getSignature(t.ctxOf(only2), {
      orgId: t.org.id,
      acceptanceId: t.id,
      object: stored?.signature_object as string,
      kekVersion: 2,
      wrappedDek: new Uint8Array(stored?.wrapped_dek ?? []),
      iv: new Uint8Array(stored?.iv ?? []),
    });
    expect(Array.from(png ?? [])).toEqual(Array.from(PNG));
    expect(retireProblems(input(done, 86_400_001 * 2))).toEqual([]);
  });

  it('retire refuses while a signature still uses the old KEK', async () => {
    const t = await setup();
    // A row that does not open (wrong org in its AAD) cannot move, so it stays on KEK_V1.
    await run(t.base.DB, 'PRAGMA foreign_keys = OFF');
    await run(
      t.base.DB,
      'UPDATE scan_agreement_acceptances SET wrapped_dek = zeroblob(60) WHERE id = ?',
      [t.id],
    );
    const done = await untilDone(t);
    expect((await row(t))?.kek_version).toBe(1);
    expect(done.unreadable).toBe(1);
    expect(done.remaining['1']).toBe(1);
    const problems = retireProblems(input(done, 86_400_001 * 2));
    expect(problems.join(' ')).toContain('still used KEK_V1');
  });
});
