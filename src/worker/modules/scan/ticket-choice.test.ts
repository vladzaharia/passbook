import { beforeAll, describe, expect, it } from 'vitest';
import { ScanInputSchema } from '../../../shared/contracts/scan-act.ts';
import { first, run } from '../../platform/db.ts';
import {
  act,
  CHECK_IN,
  kit,
  out,
  reviseReplayTemplate,
  setupActionFixture,
  tpl,
} from './act-test-fixtures.ts';
import { enrolledSunTag, sunCounter, sunKeyset, sunTap } from './sun-test-fixtures.ts';
import {
  actTag,
  bindTag,
  holder,
  nextUid,
  ownedPass,
  resolveTag,
  tagsOn,
} from './tags-resolve-test-fixtures.ts';
import { setPass } from './test-kit.ts';

let ticket: string;

beforeAll(async () => {
  await setupActionFixture();
  await tagsOn();
  ticket = await kit.scanTemplate('Ticket', { actions: [{ ...CHECK_IN, repeat: 'once' }] });
  await reviseReplayTemplate(ticket, (manifest) => {
    manifest.inputs.properties!.seat = { type: 'string', 'x-scan': 'desk' };
  });
});

async function setup(secure = false) {
  const event = await kit.event({ mode: 'test', templateIds: [ticket] });
  const scanner = (role: 'door' | 'desk' = 'desk') =>
    kit.scanner({
      mode: 'test',
      eventId: event.id,
      templateIds: [ticket],
      settings: { roleWithoutSignIn: role, flow: 'choose', tags: { confirmBasic: 'none' } },
    });
  const desk = await scanner();
  const userId = await holder();
  const issue = (seat: string) => ownedPass(ticket, userId, { seat }, { mode: 'test' });
  const a = await issue('A1');
  const b = await issue('B2');
  const uid = nextUid();
  const keyset = secure ? await sunKeyset(kit, kit.org.id, { mode: 'test' }) : null;
  const sun = keyset ? await enrolledSunTag(kit, keyset, uid, a, 5) : null;
  if (sun)
    await kit.env.DB.prepare('DELETE FROM tag_bindings WHERE tag_id = ?').bind(sun.tagId).run();
  await bindTag(uid, a, { userId });
  const tag = keyset ? await sunTap(keyset, uid, 6) : { uid, tech: 'a', source: 'native' };
  const input = { tag, method: 'nfc' };
  const choose = (proof: string, confirmed = true) =>
    act(desk.headers, { ...input, ticketProof: proof }, { actionId: CHECK_IN.id, confirmed }).then(
      out,
    );
  return { a, b, scanner, issue, userId, desk, uid, input, sun, choose };
}

const used = (passId: string) =>
  first(kit.env.DB, 'SELECT 1 FROM scan_gates WHERE pass_id = ?', [passId]);

describe('a single ticket choice from a Test tap', () => {
  it('rejects a choice mixed with another credential', () => {
    const read = {
      tag: { uid: nextUid(), tech: 'a', source: 'native' },
      method: 'nfc',
      ticketProof: 'proof',
    };
    expect(ScanInputSchema.safeParse(read).success).toBe(true);
    expect(ScanInputSchema.safeParse({ ...read, passId: 'pass' }).success).toBe(false);
    expect(ScanInputSchema.safeParse({ ...read, code: 'code' }).success).toBe(false);
  });

  it('shows only authorized seats, requires confirmation and checks in B alone', async () => {
    const { a, b, userId, uid, desk, choose, scanner } = await setup();
    const hidden = await ownedPass(tpl, userId, {}, { mode: 'test' });
    expect((await resolveTag((await scanner('door')).headers, uid)).tickets).toBeUndefined();
    const shown = await resolveTag(desk.headers, uid);
    expect(shown).toMatchObject({
      kind: 'refused',
      reason: 'ambiguous',
      card: null,
      display: null,
    });
    expect(shown.tickets?.map((t) => t.seat)).toEqual(['A1', 'B2']);
    for (const secret of [a.id, b.id, hidden.id, userId, uid, 'Anna Popescu'])
      expect(JSON.stringify(shown)).not.toContain(secret);
    const proof = shown.tickets![1]!.ticketProof;
    expect(
      await actTag(desk.headers, uid, { confirmed: true, actionId: CHECK_IN.id }, { passId: b.id }),
    ).toMatchObject({ reason: 'ambiguous' });
    expect(await choose(proof, false)).toMatchObject({ kind: 'refused' });
    expect(await used(a.id)).toBeNull();
    expect(await used(b.id)).toBeNull();
    expect(await choose(proof)).toMatchObject({ kind: 'ok', reason: null });
    expect(await used(a.id)).toBeNull();
    expect(await used(b.id)).not.toBeNull();
    expect(await choose(proof)).toMatchObject({ kind: 'refused' });
  });

  it('refuses another device, altered read, stale set and withdrawn pass', async () => {
    const { a, b, desk, uid, choose, issue, scanner } = await setup();
    const proof = (await resolveTag(desk.headers, uid)).tickets![1]!.ticketProof;
    const over = { confirmed: true, actionId: CHECK_IN.id };
    expect(
      await actTag((await scanner()).headers, uid, over, { ticketProof: proof }),
    ).toMatchObject({ reason: 'tag_invalid' });
    expect(await actTag(desk.headers, nextUid(), over, { ticketProof: proof })).toMatchObject({
      reason: 'tag_invalid',
    });
    await issue('C3');
    expect(await choose(proof)).toMatchObject({ kind: 'refused' });
    const next = (await resolveTag(desk.headers, uid)).tickets!.find(
      (t) => t.seat === 'B2',
    )!.ticketProof;
    await setPass(kit, b.id, "status = 'voided'", []);
    expect(await choose(next)).toMatchObject({ kind: 'refused' });
    expect(await used(a.id)).toBeNull();
    expect(await used(b.id)).toBeNull();
  });

  it('invalidates the proof on a new binding or expiry', async () => {
    const { uid, desk, choose, a, b, userId } = await setup();
    const proof = (await resolveTag(desk.headers, uid)).tickets![1]!.ticketProof;
    await run(
      kit.env.DB,
      "UPDATE tag_bindings SET ended_at=?, ended_by_type='user', ended_by=?, end_cause='admin' WHERE pass_id=?",
      [kit.clock.now(), userId, a.id],
    );
    await bindTag(uid, a, { userId });
    expect(await choose(proof)).toMatchObject({ kind: 'refused' });
    const next = (await resolveTag(desk.headers, uid)).tickets![1]!.ticketProof;
    kit.clock.advance(30_000);
    expect(await choose(next)).toMatchObject({ kind: 'refused', reason: 'tag_invalid' });
    expect(await used(a.id)).toBeNull();
    expect(await used(b.id)).toBeNull();
  });

  it('spends a Secure counter once, after an ambiguous action and explicit choice', async () => {
    const { a, b, desk, input, sun, choose } = await setup(true);
    const shown = await out(await act(desk.headers, input));
    expect(shown).toMatchObject({ kind: 'refused', reason: 'ambiguous' });
    expect(shown.tickets?.map((t) => t.seat)).toEqual(['A1', 'B2']);
    expect(await sunCounter(kit, sun!.tagId)).toBe(5);
    const proof = shown.tickets![1]!.ticketProof;
    expect(await choose(proof)).toMatchObject({ kind: 'ok', reason: null });
    expect(await sunCounter(kit, sun!.tagId)).toBe(6);
    expect(await choose(proof)).toMatchObject({ reason: 'tag_invalid' });
    expect(await used(a.id)).toBeNull();
    expect(await used(b.id)).not.toBeNull();
  });
});
