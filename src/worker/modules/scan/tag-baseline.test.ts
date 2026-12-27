import { beforeAll, describe, expect, it, vi } from 'vitest';
import { type CardSession, toBytes } from '../../../web/scan/input/reader/card-link.ts';
import { readTag } from '../../../web/scan/input/reader/read-tag.ts';
import { scanBaseline } from '../../../web/scan/input/reader/scan-baseline-test-support.ts';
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

  it('loads eight user candidates and evaluates four, leaving the eligible fifth unchecked', async () => {
    const access = await accessTemplate();
    const scanner = await kit.scanner({
      templateIds: [access],
      settings: { roleWithoutSignIn: 'desk' },
    });
    const user = await holder();
    const uid = nextUid();
    const passes = [];
    for (let i = 0; i < 9; i++) {
      const pass = await ownedPass(access, user, { plan: i === 4 ? 'gold' : 'off_peak' });
      passes.push(pass);
      if (i === 0) await bindTag(uid, pass, { userId: user });
      kit.clock.advance(1);
    }
    kit.clock.advance(6 * HOUR);
    const answer = await resolveTag(scanner.headers, uid);
    expect(answer.tag?.count).toBe(8);
    expect(answer.tag?.passes?.map((p) => p.passId)).toEqual(passes.slice(0, 8).map((p) => p.id));
    expect(answer.tag?.passes?.map((p) => p.state)).toEqual([
      'used',
      'refused',
      'refused',
      'refused',
      'unchecked',
      'unchecked',
      'unchecked',
      'unchecked',
    ]);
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
