import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLimit } from '../../../../test/helpers/index.ts';
import { all, first, run } from '../../platform/db.ts';
import { type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { pairKiosk } from './lookup-test-fixtures.ts';
import { getSignature } from './signature-store.ts';
import { PNG } from './signature-test-fixtures.ts';
import { WALK_INS_PER_10_MIN } from './walk-in-caps.ts';

let kit: ScanKit;
let templateId: string;
let kiosk: Record<string, string>;
let versionId: string;
let keySeq = 0;

const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const SIGNED = b64(PNG);
const details = { firstName: 'Zelda', lastName: 'Quartermain', email: 'Zelda.Q@Example.com' };

function body(over: Record<string, unknown> = {}, accept: Record<string, unknown> = {}) {
  return {
    details,
    acceptances: [
      {
        versionId,
        signerRole: 'self',
        typedName: 'Zelda Quartermain',
        signature: SIGNED,
        ...accept,
      },
    ],
    idempotencyKey: `walk-in-key-${++keySeq}`,
    ...over,
  };
}
const walkIn = (b: unknown, headers = kiosk) => kit.post(headers, '/kiosk/walk-in', b);
let base: number[] = [0, 0];
const passes = async () =>
  (await first<{ n: number }>(kit.env.DB, 'SELECT COUNT(*) AS n FROM passes'))?.n ?? 0;
const objects = async () => (await kit.env.BUCKET.list({ prefix: 'orgs/' })).objects.length;
const codeOf = async (res: Response) => ((await res.json()) as { code?: string }).code;

async function seedAgreement(minors: 'none' | 'guardian' = 'guardian') {
  const [agreement, version] = [kit.fx.ids.id(), kit.fx.ids.id()];
  await run(
    kit.env.DB,
    "INSERT INTO scan_agreements (id, org_id, mode, kind, title, minors, created_at, updated_at) VALUES (?, ?, 'live', 'waiver', 'W', ?, 1, 1)",
    [agreement, kit.org.id, minors],
  );
  await run(
    kit.env.DB,
    "INSERT INTO scan_agreement_versions (id, agreement_id, org_id, mode, version, title, body, created_at, published_at) VALUES (?, ?, ?, 'live', 1, 'W', 'b', 1, 1)",
    [version, agreement, kit.org.id],
  );
  return { agreement, version };
}

async function pair(agreementIds: string[], over: object = {}) {
  return (
    await pairKiosk(kit, templateId, {
      entries: { pass: true, findMe: true, code: false, walkIn: true, leaving: true },
      walkIn: {
        templateId,
        fields: [
          { key: 'firstName', required: true },
          { key: 'lastName', required: true },
          { key: 'email', required: true },
        ],
        agreementIds,
        emailHost: false,
        handoff: 'qr',
      },
      ...over,
    })
  ).headers;
}

beforeEach(async () => {
  kit = await setupScanKit();
  await setLimit(kit.env.DB, kit.org.id, 'scanning.kioskWalkIn', 1);
  templateId = await kit.scanTemplate('Walk-in', {
    actions: [{ id: 'enter', label: 'Check in', kind: 'check_in' }],
  });
  const a = await seedAgreement();
  versionId = a.version;
  kiosk = await pair([a.agreement]);
  base = [await passes(), await objects()];
});

afterEach(() => vi.restoreAllMocks());

describe('walk-in', () => {
  it('issues, stores the acceptance with an encrypted signature, and checks in', async () => {
    const res = await walkIn(body());
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      screen: 'welcome',
      greet: 'Zelda',
      handoff: { url: expect.stringMatching(/^https:\/\/passbook\.mobile\/h\//) },
    });
    expect(await passes()).toBe(1);
    const row = await first<Record<string, unknown>>(
      kit.env.DB,
      'SELECT * FROM scan_agreement_acceptances',
    );
    expect(row).toMatchObject({ signer_role: 'self', typed_name: 'Zelda Quartermain' });
    expect(row?.signature_object).toBeTruthy();
    expect(row?.kek_version).toBeGreaterThan(0);
    const raw = await kit.env.BUCKET.get(String(row?.signature_key));
    expect(new Uint8Array((await raw?.arrayBuffer()) ?? new ArrayBuffer(0))).not.toEqual(PNG);
    const clear = await getSignature(kit.ctx, {
      orgId: kit.org.id,
      acceptanceId: String(row?.id),
      object: String(row?.signature_object),
      kekVersion: Number(row?.kek_version),
      wrappedDek: new Uint8Array(row?.wrapped_dek as ArrayBuffer),
      iv: new Uint8Array(row?.iv as ArrayBuffer),
    });
    expect(clear).toEqual(PNG);
    const via = await all<{ via: string }>(kit.env.DB, 'SELECT via FROM scans');
    expect(via.map((v) => v.via)).toContain('kiosk_walk_in');
  });

  it('replays a key with no second pass, object or cap, and refuses a changed body', async () => {
    const b = body();
    const first1 = (await (await walkIn(b)).json()) as { handoff?: { id: string } };
    const [p, o] = [await passes(), await objects()];
    const again = (await (await walkIn(b)).json()) as { handoff?: { id: string } };
    expect({ ...again, handoff: undefined }).toEqual({ ...first1, handoff: undefined });
    expect(first1.handoff?.id).toBeTruthy();
    expect(again.handoff?.id).toBeTruthy();
    expect(again.handoff?.id).not.toBe(first1.handoff?.id);
    expect([await passes(), await objects()]).toEqual([p, o]);
    const other = await walkIn({ ...b, details: { ...details, firstName: 'Zed' } });
    expect(other.status).toBe(422);
    expect(await codeOf(other)).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('refuses the request after the per-device cap and gives the slot back on failure', async () => {
    const open = await pair([]);
    for (let i = 0; i < WALK_INS_PER_10_MIN; i++)
      expect((await walkIn({ ...body(), acceptances: [] }, open)).status).toBe(200);
    const over = await walkIn({ ...body(), acceptances: [] }, open);
    expect(over.status).toBe(200);
    expect(await over.json()).toEqual({ screen: 'see_desk' });
    kit.clock.advance(11 * 60_000);
    expect((await walkIn({ ...body(), acceptances: [] }, open)).status).toBe(200);
  });

  it('leaves no pass and no object when the object store fails', async () => {
    const put = vi.spyOn(kit.env.BUCKET, 'put').mockRejectedValueOnce(new Error('r2 down'));
    const res = await walkIn(body());
    expect(put).toHaveBeenCalled();
    expect(res.status).toBe(503);
    expect(await codeOf(res)).toBe('KIOSK_SIGNATURE_UNAVAILABLE');
    expect([await passes(), await objects()]).toEqual(base);
  });

  it('refuses a stale, missing, extra or unfit acceptance and a bad signature', async () => {
    const stale = await walkIn(body({}, { versionId: kit.fx.ids.id() }));
    expect(await codeOf(stale)).toBe('KIOSK_AGREEMENT_STALE');
    const missing = await walkIn(body({ acceptances: [] }));
    expect(await codeOf(missing)).toBe('KIOSK_AGREEMENT_STALE');
    const extra = body();
    extra.acceptances.push({ ...extra.acceptances[0]! });
    expect(await codeOf(await walkIn(extra))).toBe('KIOSK_AGREEMENT_STALE');
    const none = await seedAgreement('none');
    const k2 = await pair([none.agreement]);
    const guardian = body(
      {},
      { versionId: none.version, signerRole: 'guardian', minorName: 'Kid' },
    );
    expect(await codeOf(await walkIn(guardian, k2))).toBe('KIOSK_AGREEMENT_MISMATCH');
    expect((await walkIn(body({}, { signature: b64(new Uint8Array([1, 2, 3])) }))).status).toBe(
      422,
    );
    const big = new Uint8Array(70_000);
    big.set(PNG);
    expect((await walkIn(body({}, { signature: b64(big) }))).status).toBe(422);
    expect((await walkIn(body({}, { typedName: 'Someone Else' }))).status).toBe(422);
    expect([await passes(), await objects()]).toEqual(base);
  });

  it('refuses a host of another org and an unoffered field', async () => {
    expect((await walkIn(body({ hostId: kit.fx.ids.id() }))).status).toBe(422);
    expect((await walkIn(body({ details: { ...details, phone: '+1 206 555 0100' } }))).status).toBe(
      422,
    );
    expect(await passes()).toBe(base[0]);
  });

  it('refuses Live without the plan feature, and answers see_desk for an archived template', async () => {
    await setLimit(kit.env.DB, kit.org.id, 'scanning.kioskWalkIn', 0);
    expect((await walkIn(body())).status).toBe(403);
    await setLimit(kit.env.DB, kit.org.id, 'scanning.kioskWalkIn', 1);
    await run(kit.env.DB, "UPDATE templates SET status = 'archived' WHERE id = ?", [templateId]);
    expect(await (await walkIn(body())).json()).toEqual({ screen: 'see_desk' });
    expect(await passes()).toBe(base[0]);
  });

  it('logs no guest detail', async () => {
    const sinks = (['log', 'info', 'warn', 'error'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => undefined),
    );
    await walkIn(body());
    await walkIn(body({}, { versionId: kit.fx.ids.id() }));
    const text = JSON.stringify(sinks.flatMap((s) => s.mock.calls));
    for (const secret of ['Zelda', 'Quartermain', 'example.com', SIGNED])
      expect(text).not.toContain(secret);
  });
});
