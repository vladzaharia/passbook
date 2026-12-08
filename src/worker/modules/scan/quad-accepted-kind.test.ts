import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { TEST_NOW } from '../../../../test/helpers/index.ts';
import type { AcceptedCodeKind } from '../../../shared/contracts/accepted-codes.ts';
import { scanCodeDigest } from '../passes/scan-code-at-rest.ts';
import { quadCodeOfPass } from '../quad-codes/service.ts';
import { act, kit, out, setupActionFixture } from './act-test-fixtures.ts';
import { batch, batchOf, item, ticketTemplate } from './offline-test-fixtures.ts';
import { key } from './test-kit.ts';

beforeAll(setupActionFixture);
afterEach(() => kit.clock.set(TEST_NOW));

async function door(set?: AcceptedCodeKind[]) {
  const tpl = await ticketTemplate();
  const scanner = await kit.scanner({
    templateIds: [tpl],
    ...(set ? { settings: { checkIn: { acceptedCodes: set } } } : {}),
  });
  return { tpl, headers: scanner.headers };
}

async function quadOf(passId: string) {
  const text = await quadCodeOfPass(kit.ctx, {
    id: passId,
    orgId: kit.org.id,
    mode: 'live',
    scanCodeDigest: await scanCodeDigest(await kit.codeOf(passId)),
  });
  if (!text) throw new Error('no quad');
  return text;
}

const resolve = async (headers: Record<string, string>, code: string) =>
  out(
    await kit.post(headers, '/resolve', {
      idempotencyKey: key(),
      input: { code, method: 'manual' },
      clientTs: kit.clock.now(),
    }),
  );

describe('a typed QuadCode is held to the typed kind', () => {
  it.each([{ set: ['live'] }, { set: ['live', 'print'] }] as { set: AcceptedCodeKind[] }[])(
    'is refused at /resolve, /actions and batch where the set is $set',
    async ({ set }) => {
      const { tpl, headers } = await door(set);
      const pass = await kit.scanPass(tpl);
      const text = await quadOf(pass.id);
      const resolved = await resolve(headers, text);
      expect(resolved).toMatchObject({ kind: 'refused', reason: 'code_not_accepted' });
      expect(JSON.stringify(resolved)).not.toContain(pass.id);
      const acted = await out(await act(headers, { code: text, method: 'manual' }));
      expect(acted).toMatchObject({ kind: 'refused', reason: 'code_not_accepted' });
      expect(JSON.stringify(acted)).not.toContain(pass.id);
      const [only] = (
        await batchOf(
          await batch(headers, [item(text, { method: 'manual', clientTs: TEST_NOW - 5 * 60_000 })]),
        )
      ).items;
      expect(only?.outcome).toMatchObject({ kind: 'refused', reason: 'code_not_accepted' });
    },
  );

  it.each([{ set: undefined }, { set: ['typed'] }, { set: ['live', 'typed'] }] as {
    set?: AcceptedCodeKind[];
  }[])('is admitted at /resolve, /actions and batch where the set is $set', async ({ set }) => {
    const { tpl, headers } = await door(set);
    const pass = await kit.scanPass(tpl);
    const text = await quadOf(pass.id);
    expect((await resolve(headers, text)).card?.passId).toBe(pass.id);
    expect((await out(await act(headers, { code: text, method: 'manual' }))).kind).toBe('ok');
    const other = await kit.scanPass(tpl);
    const [only] = (
      await batchOf(
        await batch(headers, [
          item(await quadOf(other.id), { method: 'manual', clientTs: TEST_NOW - 5 * 60_000 }),
        ]),
      )
    ).items;
    expect(only?.outcome.kind).toBe('ok');
  });
});
