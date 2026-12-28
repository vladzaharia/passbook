import { beforeAll, describe, expect, it, vi } from 'vitest';
import { TEST_NOW } from '../../../../test/helpers/index.ts';
import { type CardSession, toBytes } from '../../../web/scan/input/reader/card-link.ts';
import { readTag } from '../../../web/scan/input/reader/read-tag.ts';
import { scanBaseline } from '../../../web/scan/input/reader/scan-baseline-test-support.ts';
import { run } from '../../platform/db.ts';
import { accessTemplate } from './access-test-fixtures.ts';
import { act, CHECK_IN, HOUR, kit, out, setupActionFixture, tpl } from './act-test-fixtures.ts';
import { enrolledSunTag, sunCounter, sunKeyset, sunTap } from './sun-test-fixtures.ts';
import {
  bindTag,
  holder,
  nextUid,
  ownedPass,
  resolveTag,
  tagInput,
  tagsOn,
} from './tags-resolve-test-fixtures.ts';
import { key } from './test-kit.ts';

// The real resolver has already checked the tag, binding and SUN freshness when selection starts.
// Only the fixture observes these boundaries. No extra reads or production tracing.
const measurement = vi.hoisted(() => ({ current: null as ReturnType<typeof scanBaseline> | null }));

vi.mock('./tag-choose.ts', async (original) => {
  const actual = await original<typeof import('./tag-choose.ts')>();
  return {
    ...actual,
    async chooseTagPass(...args: Parameters<typeof actual.chooseTagPass>) {
      const trace = measurement.current;
      trace?.mark('verification');
      const choice = await actual.chooseTagPass(...args);
      if (choice) trace?.mark('selection');
      return choice;
    },
  };
});

beforeAll(async () => {
  await setupActionFixture();
  await tagsOn();
});

function card(uid: string, uri?: string): CardSession {
  const responses = [toBytes(`${uid}9000`)];
  if (uri) {
    const text = new TextEncoder().encode(uri.slice('https://'.length));
    const record = Uint8Array.of(0xd1, 1, text.length + 1, 0x55, 4, ...text);
    responses.push(
      toBytes('9000'),
      toBytes('9000'),
      toBytes('000F2000FF00FF0406E104010000009000'),
      toBytes('9000'),
      Uint8Array.of(0, record.length, 0x90, 0),
      Uint8Array.of(...record, 0x90, 0),
    );
  }
  return {
    atr: toBytes(uri ? '3B8180018080' : '3B8F8001804F0CA000000306030001000000006A'),
    exchange: async () => ({ responses: responses.splice(0, 1) }),
    done() {},
  };
}

async function present(session: CardSession) {
  const scanner = await kit.scanner({
    templateIds: [tpl],
    settings: { tags: { confirmBasic: 'none' } },
  });
  const trace = scanBaseline();
  const tag = await readTag(session);
  expect(tag.incomplete).toBeUndefined();
  trace.mark('read');
  const input = { tag, method: 'nfc' };
  const idempotencyKey = key();
  measurement.current = trace;
  try {
    const outcome = await out(await act(scanner.headers, input, { idempotencyKey }));
    expect(outcome).toMatchObject({ kind: 'ok', scanId: expect.any(String) });
    trace.mark('durableResult');
    const sample = trace.sample();
    expect(Object.keys(sample.durationsMs)).toEqual([
      'read',
      'verification',
      'selection',
      'durableResult',
    ]);
    // biome-ignore lint/suspicious/noConsole: the fixture reports only its own phase durations
    console.info('Scan baseline', sample);
    return { outcome, input, scanner, idempotencyKey };
  } finally {
    measurement.current = null;
  }
}

describe('NFC scan fixtures', () => {
  it('returns one durable result for repeated submissions of a UID tap', async () => {
    const uid = nextUid();
    await bindTag(uid, await kit.scanPass(tpl));
    const { outcome, input, scanner, idempotencyKey } = await present(card(uid));
    expect(await out(await act(scanner.headers, input, { idempotencyKey }))).toMatchObject({
      scanId: outcome.scanId,
      replay: true,
    });
  });

  it('checks a secure URI once per action and rejects a new claim for the same counter', async () => {
    const uid = nextUid();
    const keys = await sunKeyset(kit, kit.org.id);
    const { tagId } = await enrolledSunTag(kit, keys, uid, await kit.scanPass(tpl), 5);
    const tap = await sunTap(keys, uid, 6);
    const { input, scanner } = await present(card(uid, tap.ndef.value));
    expect(await out(await act(scanner.headers, input))).toMatchObject({ reason: 'tag_invalid' });
    expect(await sunCounter(kit, tagId)).toBe(6);
  });

  it.each([5, 9, 17, 33, 65])('selects the only eligible pass at position %i', async (position) => {
    kit.clock.set(TEST_NOW);
    const access = await accessTemplate();
    const scanner = await kit.scanner({
      templateIds: [access],
      settings: { roleWithoutSignIn: 'desk' },
    });
    const user = await holder();
    const uid = nextUid();
    const anchor = await ownedPass(access, user, { plan: 'off_peak' });
    await bindTag(uid, anchor, { userId: user });
    // Seed the intervening records in one write. The winner is a real issued pass on the next tick.
    await run(
      kit.env.DB,
      `WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n < ?)
      INSERT INTO passes (id,org_id,identity_id,serial,template_id,template_version,auth_token,download_token,
        web_service_url,personalization,holder_email,owner_user_id,object_key,modified_at,created_at,mode,
        release_id,pending_pass_json)
      SELECT p.id || '-' || printf('%02d', n),p.org_id,p.identity_id,p.serial || '-' || n,
        p.template_id,p.template_version,p.auth_token,p.download_token || '-' || n,p.web_service_url,
        p.personalization,p.holder_email,p.owner_user_id,p.object_key,p.modified_at,p.created_at,p.mode,
        p.release_id,json_set(v.pass_json, '$.serialNumber', p.serial || '-' || n)
      FROM passes p JOIN pass_versions v ON v.pass_id=p.id AND v.version=p.version CROSS JOIN seq
      WHERE p.id=?`,
      [position - 2, anchor.id],
    );
    kit.clock.advance(1);
    const winner = await ownedPass(access, user, { plan: 'gold' });
    if (position < 9) {
      kit.clock.advance(1);
      await ownedPass(access, user, { plan: 'off_peak' });
    }
    kit.clock.set(TEST_NOW + 6 * HOUR);
    const answer = await resolveTag(scanner.headers, uid);
    expect(answer).toMatchObject({ kind: 'ready', card: { passId: winner.id } });
    if (position > 8) {
      expect(answer.tag?.count).toBeUndefined();
      expect(answer.tag?.passes).toBeUndefined();
    } else {
      expect(answer.tag?.passes?.find((p) => p.state === 'used')?.passId).toBe(winner.id);
    }
  });

  it('routes an approved NDEF link and its QR equivalent to the same pass', async () => {
    const origin = 'https://wallet.test/member/';
    const template = await kit.scanTemplate(
      'Link',
      { actions: [CHECK_IN] },
      {
        barcode: `${origin}{{pass.scanCode}}`,
      },
    );
    const scanner = await kit.scanner({ templateIds: [template] });
    const pass = await kit.scanPass(template);
    const value = `${origin}${pass.scanCode}`;
    const tag = { ...tagInput(nextUid()).tag, ndef: { type: 'U', value } };
    for (const input of [
      { tag, method: 'nfc' },
      { code: value, method: 'camera' },
    ]) {
      const res = await kit.post(scanner.headers, '/resolve', {
        input,
        idempotencyKey: key(),
        clientTs: kit.clock.now(),
      });
      expect(await out(res)).toMatchObject({ kind: 'ready', card: { passId: pass.id } });
    }
  });
});
