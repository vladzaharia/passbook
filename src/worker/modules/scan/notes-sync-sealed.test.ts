import { beforeAll, describe, expect, it } from 'vitest';
import { fakeRateLimiter } from '../../../../test/helpers/index.ts';
import { all, run } from '../../platform/db.ts';
import { fromBase64, toBase64 } from '../../platform/ids.ts';
import { seal } from './offline-seal-test-support.ts';
import { seedRolling } from './rolling-test-fixtures.ts';
import { key, type ScanKit, setupScanKit } from './test-kit.ts';

let kit: ScanKit;
let templateId: string;

beforeAll(async () => {
  kit = await setupScanKit();
  templateId = await kit.scanTemplate('Sealed sync', {
    actions: [{ id: 'enter', label: 'Check in', kind: 'check_in' }],
  });
});

type Out = { items: { status: string; code?: string; note?: { id: string } }[] };
const noteCount = async (passId: string) =>
  (await all(kit.env.DB, 'SELECT 1 FROM pass_notes WHERE pass_id = ?', [passId])).length;

async function setup() {
  const desk = await kit.scanner({
    templateIds: [templateId],
    settings: { roleWithoutSignIn: 'desk' },
  });
  const session = (await (await kit.get(desk.headers, '/session')).json()) as {
    offlineSeal?: { kid: string; spki: string };
  };
  if (!session.offlineSeal) throw new Error('no seal');
  const s = session.offlineSeal;
  const sealedItem = async (
    code: string,
    over: { scannerId?: string; k?: string; aadKey?: string; aad?: string; kid?: string } = {},
  ) => {
    const k = over.k ?? key();
    const aad = over.aad ?? `note|${over.scannerId ?? desk.id}|${over.aadKey ?? k}`;
    return {
      target: {
        sealed: await seal(s.spki, over.kid ?? s.kid, code, aad),
        method: 'camera' as const,
      },
      body: 'Left a bag at the desk',
      idempotencyKey: k,
      clientTs: kit.clock.now(),
    };
  };
  const sync = async (items: unknown[]) =>
    (await (await kit.post(desk.headers, '/notes/sync', { items })).json()) as Out;
  return { sealedItem, sync, s, desk };
}

describe('POST /scan/notes/sync with a sealed target', () => {
  it('saves a sealed target as a plain code, and a replay answers the same note', async () => {
    const pass = await kit.scanPass(templateId);
    const { sealedItem, sync } = await setup();
    const queued = await sealedItem(pass.scanCode ?? '');
    const first = await sync([queued]);
    expect(first.items[0]).toMatchObject({
      status: 'saved',
      idempotencyKey: queued.idempotencyKey,
    });
    const again = await sync([queued]);
    expect(again.items[0]?.note?.id).toBe(first.items[0]?.note?.id);
    expect(await noteCount(pass.id)).toBe(1);
  });

  it('refuses a tampered, foreign-scanner or foreign-key seal per item, saving nothing', async () => {
    const pass = await kit.scanPass(templateId);
    const { sealedItem, sync } = await setup();
    const tampered = await sealedItem(pass.scanCode ?? '');
    const ct = fromBase64(tampered.target.sealed.ct);
    ct[0] = (ct[0] ?? 0) ^ 1;
    tampered.target.sealed.ct = toBase64(ct);
    const foreign = await sealedItem(pass.scanCode ?? '', { scannerId: 'another-scanner' });
    const otherKey = await sealedItem(pass.scanCode ?? '', { kid: 'other-kid' });
    const ok = await sealedItem(pass.scanCode ?? '');
    const res = await sync([tampered, foreign, otherKey, ok]);
    expect(res.items.map((i) => i.status)).toEqual(['dropped', 'dropped', 'dropped', 'saved']);
    expect(res.items.slice(0, 3).map((i) => i.code)).toEqual(Array(3).fill('NOTE_SEAL'));
    expect(JSON.stringify(res.items.slice(0, 3))).not.toContain(pass.scanCode ?? 'x');
    expect(await noteCount(pass.id)).toBe(1);
  });

  it('does not charge the replay of a sealed item', async () => {
    const pass = await kit.scanPass(templateId);
    const { sealedItem, sync } = await setup();
    const queued = await sealedItem(pass.scanCode ?? '');
    await sync([queued]);
    const real = kit.env.RL_SCAN_LOOKUP;
    try {
      kit.env.RL_SCAN_LOOKUP = fakeRateLimiter({ limit: 0 });
      const again = await sync([queued]);
      expect(again.items[0]?.status).toBe('saved');
    } finally {
      kit.env.RL_SCAN_LOOKUP = real;
    }
  });

  it('drops a static code of a rolling pass', async () => {
    const pass = await kit.scanPass(templateId);
    await seedRolling(kit, pass, 600);
    const { sealedItem, sync } = await setup();
    const res = await sync([await sealedItem(pass.scanCode ?? '')]);
    expect(res.items[0]).toMatchObject({ status: 'dropped', code: 'NOTE_TARGET' });
    expect(await noteCount(pass.id)).toBe(0);
  });

  it('refuses a seal made for another idempotency key, with the right kid', async () => {
    const pass = await kit.scanPass(templateId);
    const { sealedItem, sync } = await setup();
    const res = await sync([await sealedItem(pass.scanCode ?? '', { aadKey: key() })]);
    expect(res.items[0]).toMatchObject({ status: 'dropped', code: 'NOTE_SEAL' });
    expect(await noteCount(pass.id)).toBe(0);
  });

  it('does not charge a seal that fails to open', async () => {
    const pass = await kit.scanPass(templateId);
    const { sealedItem, sync } = await setup();
    const real = kit.env.RL_SCAN_LOOKUP;
    try {
      kit.env.RL_SCAN_LOOKUP = fakeRateLimiter({ limit: 0 });
      const res = await sync([await sealedItem(pass.scanCode ?? '', { aadKey: key() })]);
      expect(res.items[0]).toMatchObject({ status: 'dropped', code: 'NOTE_SEAL' });
    } finally {
      kit.env.RL_SCAN_LOOKUP = real;
    }
  });

  it('drops a sealed target of a device with no seal key', async () => {
    const pass = await kit.scanPass(templateId);
    const { sealedItem, sync, desk } = await setup();
    const queued = await sealedItem(pass.scanCode ?? '');
    await run(kit.env.DB, 'DELETE FROM scan_offline_seal_keys WHERE scanner_id = ?', [desk.id]);
    const res = await sync([queued]);
    expect(res.items[0]).toMatchObject({ status: 'dropped', code: 'NOTE_SEAL' });
    expect(await noteCount(pass.id)).toBe(0);
  });

  it('drops a sealed code outside the device scope as a bad target', async () => {
    const other = await kit.scanTemplate('Sealed sync other', {
      actions: [{ id: 'enter', label: 'Check in', kind: 'check_in' }],
    });
    const pass = await kit.scanPass(other);
    const { sealedItem, sync } = await setup();
    const res = await sync([await sealedItem(pass.scanCode ?? '')]);
    expect(res.items[0]).toMatchObject({ status: 'dropped', code: 'NOTE_TARGET' });
    expect(await noteCount(pass.id)).toBe(0);
  });

  it('answers a pass id of "sealed" as an unknown pass', async () => {
    const { sync } = await setup();
    const k = key();
    const res = await sync([
      { target: { passId: 'sealed' }, body: 'x', idempotencyKey: k, clientTs: kit.clock.now() },
    ]);
    expect(res.items[0]).toMatchObject({ status: 'dropped', code: 'PASS_NOT_FOUND' });
  });

  it('does not open a scan-batch seal as a note target', async () => {
    const pass = await kit.scanPass(templateId);
    const { sync, s, desk } = await setup();
    const k = key();
    const batchSeal = await seal(s.spki, s.kid, pass.scanCode ?? '', `${desk.id}|${k}`);
    const res = await sync([
      {
        target: { sealed: batchSeal, method: 'camera' },
        body: 'x',
        idempotencyKey: k,
        clientTs: kit.clock.now(),
      },
    ]);
    expect(res.items[0]).toMatchObject({ status: 'dropped', code: 'NOTE_SEAL' });
    expect(await noteCount(pass.id)).toBe(0);
  });

  it('does not open a note seal as a scan-batch item', async () => {
    const scanner = await kit.scanner({
      templateIds: [templateId],
      settings: { offline: true, whenOffline: 'list' },
    });
    const pass = await kit.scanPass(templateId);
    const session = (await (await kit.get(scanner.headers, '/session')).json()) as {
      offlineSeal: { kid: string; spki: string };
    };
    const k = key();
    const noteSeal = await seal(
      session.offlineSeal.spki,
      session.offlineSeal.kid,
      pass.scanCode ?? '',
      `note|${scanner.id}|${k}`,
    );
    const res = await kit.post(scanner.headers, '/batch', {
      items: [
        {
          idempotencyKey: k,
          sealed: noteSeal,
          method: 'camera',
          clientTs: kit.clock.now(),
          door: 'unverified',
        },
      ],
    });
    const body = (await res.json()) as {
      items: { outcome: { kind: string }; unreadable?: boolean }[];
    };
    expect(body.items[0]).toMatchObject({ unreadable: true });
    expect(body.items[0]?.outcome.kind).not.toBe('ok');
    const scans = await all(kit.env.DB, 'SELECT 1 FROM scans WHERE pass_id = ?', [pass.id]);
    expect(scans.length).toBe(0);
  });
});
