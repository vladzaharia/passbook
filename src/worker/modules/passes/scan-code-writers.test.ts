import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { setAtRest } from '../../../../test/helpers/at-rest.ts';
import { first, run } from '../../platform/db.ts';
import { sha256Hex } from '../../platform/ids.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import type { createPassRow } from './create.ts';
import { finishCredentialTransfer, startCredentialTransfer } from './credential-transfer.ts';
import type { Kit } from './pass-test-fixtures.ts';
import { publishPass } from './publish.ts';
import { getPass } from './repo-read-pass.ts';
import { readScanCodeSeal } from './repo-scan-code-seal.ts';
import { SCAN_CODE_SENTINEL } from './scan-code-at-rest.ts';
import { revealScanCode } from './scan-code-seal.ts';
import { setupCodeKit } from './scan-code-test-fixtures.ts';

let kit: Kit;
let make: (input?: Record<string, unknown>) => ReturnType<typeof createPassRow>;
const actor = { type: 'user', id: 'u1' } as const;
const system = { type: 'system', id: null } as const;

beforeAll(async () => {
  ({ kit, make } = await setupCodeKit());
});

afterEach(() => {
  setAtRest();
});

const codeOf = async (id: string) => {
  const pass = await getPass(kit.env.DB, id);
  if (!pass) throw new Error('Missing pass');
  const seal = await readScanCodeSeal(kit.env.DB, pass.orgId, pass.id);
  return { pass, seal, code: await revealScanCode(kit.env, pass, seal) };
};

const storedJson = async (id: string) =>
  (
    await first<{ pass_json: string }>(
      kit.env.DB,
      'SELECT pass_json FROM pass_versions WHERE pass_id = ? ORDER BY version DESC LIMIT 1',
      [id],
    )
  )?.pass_json ?? '';

const on = () => {
  setAtRest({ redact: true });
};

describe('scan code writers', () => {
  it('create writes a seal that opens to the column value', async () => {
    const made = await make();
    const { pass, seal, code } = await codeOf(made.id);
    expect(seal).not.toBeNull();
    expect(await sha256Hex(code ?? '')).toBe(pass.scanCodeDigest);
  });

  it('create stores the digest and a redacted JSON when the switches are on', async () => {
    on();
    const made = await make();
    const { pass, seal, code } = await codeOf(made.id);
    expect(code).toMatch(/^[A-Z2-7]{26}$/);
    expect(pass.scanCodeDigest).toBe(await sha256Hex(code ?? ''));
    expect(seal).not.toBeNull();
    const text = await storedJson(made.id);
    expect(text).not.toContain(code ?? '?');
    expect(text).toContain(SCAN_CODE_SENTINEL);
  });

  it('a rotating publish replaces the seal and the column together', async () => {
    on();
    const made = await make();
    const before = await codeOf(made.id);
    await publishPass(jobCtxOf(kit), {
      passId: made.id,
      cause: 'admin',
      actor,
      rotateScanCode: true,
      mutate: () => ({}),
    });
    const after = await codeOf(made.id);
    expect(after.code).not.toBe(before.code);
    expect(after.pass.scanCodeDigest).toBe(await sha256Hex(after.code ?? ''));
  });

  it('an unchanged publish keeps the seal and the code', async () => {
    on();
    const made = await make();
    const before = await codeOf(made.id);
    const { changed } = await publishPass(jobCtxOf(kit), {
      passId: made.id,
      cause: 'admin',
      actor,
      mutate: () => ({}),
    });
    expect(changed).toBe(false);
    expect((await codeOf(made.id)).code).toBe(before.code);
  });

  it('a transfer mints a new code and seal', async () => {
    on();
    const made = await make();
    const before = await codeOf(made.id);
    const { getHolderPass } = await import('../holders/repo.ts');
    const expected = await getHolderPass(kit.env.DB, made.id, null);
    if (!expected) throw new Error('Missing holder source');
    const result = await startCredentialTransfer(
      jobCtxOf(kit),
      system,
      made.id,
      { holderEmail: 'next@example.test', ownerUserId: null },
      null,
      { kind: 'tenant-holder', expected },
    );
    expect(await finishCredentialTransfer(jobCtxOf(kit), result.transferId)).toEqual(result);
    const after = await codeOf(made.id);
    expect(after.code).not.toBe(before.code);
    expect(after.pass.scanCodeDigest).toBe(await sha256Hex(after.code ?? ''));
    expect(await storedJson(made.id)).not.toContain(after.code ?? '?');
  });
});

describe('a caller cannot choose the code', () => {
  const plant = 'PLANTEDPLANTEDPLANTEDPLANT';
  it('ignores scanCode and scan_code in the input', async () => {
    on();
    const made = await make({ scanCode: plant, scan_code: plant });
    const { pass, code } = await codeOf(made.id);
    expect(code).not.toBe(plant);
    expect(pass.scanCodeDigest).not.toBe(await sha256Hex(plant));
  });

  it('refuses the sentinel in the input', async () => {
    on();
    await expect(make({ memberName: SCAN_CODE_SENTINEL })).rejects.toMatchObject({
      code: 'SCAN_CODE_RESERVED',
    });
  });
});

/** A pass from before scan codes: no code, no seal. The transfer guard is lifted for the one update. */
async function makeLegacy(): Promise<string> {
  const made = await make();
  const guard = await first<{ sql: string }>(
    kit.env.DB,
    "SELECT sql FROM sqlite_master WHERE name = 'pass_credential_transfer_required'",
  );
  await run(kit.env.DB, 'DROP TRIGGER pass_credential_transfer_required');
  await run(kit.env.DB, 'UPDATE passes SET scan_code = NULL WHERE id = ?', [made.id]);
  await run(kit.env.DB, guard?.sql ?? '');
  await run(kit.env.DB, 'DELETE FROM pass_scan_code_seals WHERE pass_id = ?', [made.id]);
  return made.id;
}

describe('a seal lands only with its pass update', () => {
  it('a lazy fill that lost to another writer leaves no seal', async () => {
    on();
    const made = { id: await makeLegacy() };
    const other = await sha256Hex('OTHERWRITERCODE');
    let rival: Promise<unknown> = Promise.resolve();
    await publishPass(jobCtxOf(kit), {
      passId: made.id,
      cause: 'admin',
      actor,
      mutate: () => {
        // Queued before the publish's own statements, so it lands first.
        rival = run(kit.env.DB, 'UPDATE passes SET scan_code = ? WHERE id = ?', [other, made.id]);
        return { personalization: { memberName: 'Changed Name' } } as never;
      },
    });
    await rival;
    const pass = await getPass(kit.env.DB, made.id);
    expect(pass?.scanCodeDigest).toBe(other);
    expect(await readScanCodeSeal(kit.env.DB, kit.org.id, made.id)).toBeNull();
  });

  it('a lazy fill that wins writes the seal with the column', async () => {
    on();
    const made = { id: await makeLegacy() };
    await publishPass(jobCtxOf(kit), {
      passId: made.id,
      cause: 'admin',
      actor,
      mutate: () => ({ personalization: { memberName: 'Changed Name' } }) as never,
    });
    const { pass, code } = await codeOf(made.id);
    expect(code).toMatch(/^[A-Z2-7]{26}$/);
    expect(pass.scanCodeDigest).toBe(await sha256Hex(code ?? ''));
  });
});

describe('a seal row keeps its pass and org', () => {
  it('refuses to move to another pass, org or mode', async () => {
    const made = await make();
    for (const [column, value] of [
      ['pass_id', 'other-pass'],
      ['org_id', 'other-org'],
      ['mode', 'test'],
    ] as const) {
      await expect(
        run(kit.env.DB, `UPDATE pass_scan_code_seals SET ${column} = ? WHERE pass_id = ?`, [
          value,
          made.id,
        ]),
      ).rejects.toThrow();
    }
    expect(await readScanCodeSeal(kit.env.DB, kit.org.id, made.id)).not.toBeNull();
  });
});
