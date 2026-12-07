import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BADGE_LEVEL } from '../../../shared/contracts/assurance.ts';
import type { ReaderState } from '../../../shared/contracts/reader-bridge.ts';
import { sessionFixture } from '../boot/session.test-support.ts';
import { ok, setup } from './badge-flow.test-support.ts';
import { createNativeReaders, READER_APDU_MS } from './native-readers.ts';
import { createReaderSource } from './reader/reader-source.ts';
import type { TagReadVectors } from './reader/vectors.ts';

const vectors = JSON.parse(readFileSync('test/vectors/tag-read.json', 'utf8')) as TagReadVectors;
const BASIC = 'NTAG213 with a URL record';
const SECURE = 'Type 4 NDEF tag as the NTAG 424 DNA lays it out, two chunks';
const RID = 'r-0123abcd';
const reader: ReaderState = {
  id: RID,
  model: 'acr1555u',
  transport: 'usb',
  state: 'ready',
  active: false,
  mode: 'app',
  pinned: true,
  pinnedBy: 'device',
  passThrough: true,
};

/** A reader on the bridge, feeding the badge claims the way the sign-in sheet wires it. */
function rig(handler: Parameters<typeof setup>[0]) {
  const t = setup(handler);
  const sent: Record<string, unknown>[] = [];
  const pending: { fn: () => void; ms: number; live: boolean }[] = [];
  const source = createReaderSource({
    clock: { now: () => Date.now() },
    role: 'scan',
    settings: () => ({ use: true }),
  });
  source.start((raw) => void t.claims.route(raw));
  const native = createNativeReaders({
    send: (op) => sent.push(op),
    now: () => Date.now(),
    role: () => 'scan',
    use: () => true,
    attach: source.attach,
    setTimeout: (fn, ms) => {
      const x = { fn, ms, live: true };
      pending.push(x);
      return x;
    },
    clearTimeout: (h) => {
      (h as { live: boolean }).live = false;
    },
  });
  native.setFeatures(['nfcReaders']);
  native.handle({ version: 2, event: 'readers', readers: [reader] });
  /** Presents the vector's card; answers each command from its transcript, or stays silent. */
  const tap = async (name: string, answer = true) => {
    const v = vectors.reads.find((r) => r.name === name);
    if (!v) throw new Error(name);
    native.handle({ version: 2, event: 'readerCard', reader: RID, session: 's', atr: v.atr });
    let done = 0;
    for (let i = 0; i < 30; i++) {
      await t.flush();
      const ops = sent.filter((o) => o.op === 'readerApdu');
      for (; answer && done < ops.length; done++) {
        const op = ops[done] as { id: string; apdus: string[] };
        const responses = op.apdus.map(
          (a) => v.steps.find((s) => s.apdu.toUpperCase() === a.toUpperCase())?.resp ?? '6A81',
        );
        native.handle({ version: 2, event: 'readerApdu', id: op.id, session: 's', responses });
      }
    }
  };
  return { ...t, tap, pending };
}

const body = (t: ReturnType<typeof rig>) =>
  t.calls[0]?.body as { read: { method: string; tag: { uid: string; ndef: { value: string } } } };

describe('badge reads from an external reader', () => {
  it.each([
    ['sign_in', '/api/v1/scan/staff/badge'],
    ['step_up', '/api/v1/scan/staff/step-up'],
  ] as const)('%s takes a Secure read with its SUN fields', async (kind, url) => {
    const t = rig(() => ok(sessionFixture()));
    t.open({ kind });
    await t.tap(SECURE);
    expect(t.calls).toHaveLength(1);
    expect(t.calls[0]?.url).toBe(url);
    expect(body(t).read.method).toBe('nfc');
    expect(body(t).read.tag.ndef.value).toContain('?p=A1B2C3D4E5F60718293A4B5C6D7E8F90&m=');
    expect(BADGE_LEVEL['secure-nfc']).toBe('medium');
    expect(t.results.map((r) => r.kind)).toEqual(['session']);
    expect(t.claims.held()).toBe(false);
  });

  it('a Basic tag carries no SUN fields, so it grades low, below the medium default', async () => {
    const t = rig(
      () =>
        new Response(JSON.stringify({ code: 'BADGE_NOT_ACCEPTED', title: 'x' }), { status: 403 }),
    );
    t.open({ kind: 'sign_in' });
    await t.tap(BASIC);
    const tag = body(t).read.tag;
    expect(tag.uid).toBe('04A1B2C3D4E5F6');
    expect(tag.ndef.value).not.toMatch(/[?&](p|m)=/);
    expect(BADGE_LEVEL['basic-nfc']).toBe('low');
    expect(t.results).toMatchObject([{ kind: 'refused', code: 'BADGE_NOT_ACCEPTED' }]);
  });

  it('override confirms with the tag read once the summary is in', async () => {
    const t = rig((url) =>
      url.endsWith('/approvals/override')
        ? ok({
            challenge: 'ov-1',
            expiresAt: 9_000,
            summary: {
              action: 'Refund',
              amount: 5,
              max: 10,
              reason: null,
              holder: 'Sam K',
              device: 'D1',
            },
          })
        : ok({ overrideId: 'o1', expiresAt: 9_000 }),
    );
    t.open({
      kind: 'override',
      start: { kind: 'act', request: { actionId: 'a' } } as never,
    });
    await t.flush();
    await t.tap(SECURE);
    const confirm = t.calls.at(-1);
    expect(confirm?.url).toContain('ov-1');
    expect(confirm?.body).toMatchObject({ read: { method: 'nfc' } });
  });

  it('a card that never answers a command gives no read after READER_APDU_MS', async () => {
    const t = rig(() => ok(sessionFixture()));
    t.open({ kind: 'sign_in' });
    await t.tap(SECURE, false);
    for (const x of t.pending.filter((p) => p.live && p.ms === READER_APDU_MS)) x.fn();
    await t.flush();
    expect(t.calls).toHaveLength(0);
    expect(t.results).toEqual([]);
    expect(t.claims.held()).toBe(true);
  });

  it('the same card held on the reader after sign-in is not a door scan', async () => {
    const t = rig(() => ok(sessionFixture()));
    t.open({ kind: 'sign_in' });
    await t.tap(SECURE);
    expect(t.results).toHaveLength(1);
    await t.tap(SECURE);
    expect(t.calls).toHaveLength(1);
  });
});
