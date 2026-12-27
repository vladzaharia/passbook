import { beforeAll, describe, expect, it } from 'vitest';
import { first } from '../../platform/db.ts';
import {
  enrolledSunTag,
  type SunKeyset,
  sunCounter,
  sunKeyset,
  sunTap,
} from '../scan/sun-test-fixtures.ts';
import { type TagScanFixture, tagScanFixture } from '../scan/tags-scan-test-fixtures.ts';
import { key } from '../scan/test-kit.ts';
import { sunTemplate } from './ntag424/sdm-layout.ts';

let f: TagScanFixture;
let issuer: SunKeyset;
beforeAll(async () => {
  f = await tagScanFixture();
  issuer = await sunKeyset(f.kit, f.kit.org.id);
});

async function stock(counter: number) {
  const { pass } = await f.pass();
  const uid = f.uid();
  const { tagId } = await enrolledSunTag(f.kit, issuer, uid, pass, counter);
  return { uid, tagId };
}

async function device() {
  const scanner = await f.door();
  return async (tag: unknown, idempotencyKey = key()) =>
    (
      await f.kit.post(scanner.headers, '/actions', {
        idempotencyKey,
        input: { method: 'nfc', tag },
        clientTs: f.kit.clock.now(),
        actionId: 'auto',
      })
    ).json<{ kind: string; reason: string | null; scanId: string | null; replay?: boolean }>();
}

describe('issuer TrueTag claims', () => {
  it('pins the complete E104 file image for a single dynamic URI', () => {
    const { file, piccOffset, macOffset } = sunTemplate('passbook.mobile', 'k0000001');
    expect(file.length).toBe(87);
    expect(Array.from(file.slice(0, 7))).toEqual([0, 0x55, 0xd1, 1, 0x51, 0x55, 4]);
    expect(new TextDecoder().decode(file.slice(7))).toBe(
      `passbook.mobile/t/k0000001?p=${'0'.repeat(32)}&m=${'0'.repeat(16)}`,
    );
    expect([piccOffset, macOffset]).toEqual([36, 71]);
  });

  it('inspects without spending and permits only one new claim across two devices', async () => {
    const { uid, tagId } = await stock(5);
    const tag = await sunTap(issuer, uid, 6);
    const desk = await f.desk();
    expect((await f.inspect(desk, tag)).status).toBe(200);
    expect(await sunCounter(f.kit, tagId)).toBe(5);
    const devices = await Promise.all([device(), device()]);
    const request = key();
    const answers = await Promise.all(devices.map((scan) => scan(tag, request)));
    expect(answers.filter((a) => a.kind === 'ok')).toHaveLength(1);
    expect(answers.filter((a) => a.reason === 'tag_invalid')).toHaveLength(1);
    const winner = answers.findIndex((a) => a.kind === 'ok');
    expect(await devices[winner]?.(tag, request)).toMatchObject({
      replay: true,
      scanId: answers[winner]?.scanId,
    });
    expect(await sunCounter(f.kit, tagId)).toBe(6);
    expect(
      await first<{ n: number }>(
        f.kit.env.DB,
        "SELECT count(*) AS n FROM scans WHERE tag_id = ? AND state = 'done' AND outcome = 'ok'",
        [tagId],
      ),
    ).toEqual({ n: 1 });
  });

  it('accepts the final counter after a gap but never accepts a delayed or wrapped value', async () => {
    const { uid, tagId } = await stock(5);
    const scan = await device();
    const max = 0xffffff;
    expect(await scan(await sunTap(issuer, uid, max))).toMatchObject({ kind: 'ok' });
    for (const ctr of [max, max - 1, 0, 1]) {
      expect(await scan(await sunTap(issuer, uid, ctr))).toMatchObject({ reason: 'tag_invalid' });
    }
    expect(await sunCounter(f.kit, tagId)).toBe(max);
  });
});
