import { beforeEach, describe, expect, it } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { first } from '../../platform/db.ts';
import { createScannerStore } from '../scan/auth-store.ts';
import { ORIGIN, type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { pairKiosk } from './lookup-test-fixtures.ts';

let kit: ScanKit;
let app: ReturnType<typeof createApp>;
let templateId: string;

beforeEach(async () => {
  kit = await setupScanKit();
  const fake = fakeAuth(ORIGIN);
  fake.bindSessions(kit.env.DB, kit.clock);
  app = createApp({
    stores: { ...fake.stores, scanners: createScannerStore(kit.env, kit.clock) },
    clock: kit.clock,
  });
  templateId = await kit.scanTemplate('Gym', {
    actions: [{ id: 'enter', label: 'Check in', kind: 'check_in' }],
  });
});

const reader = (label: string | null) => ({
  state: label ? 'ready' : 'none',
  model: label ? 'acr1552u' : null,
  transport: label ? 'usb' : null,
  pinned: true,
  pinnedBy: 'staffMenu',
  label,
  firmware: null,
  battery: null,
  code: null,
});

const beat = (headers: Record<string, string>, label: string | null) =>
  app.request(
    `${ORIGIN}/api/v1/scan/kiosk/heartbeat`,
    {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ screen: 'home', camera: 'available', nfcReader: reader(label) }),
    },
    kit.env,
    { waitUntil: () => undefined, passThroughOnException: () => undefined } as never,
  );

const audits = async (id: string) =>
  (
    await first<{ n: number }>(
      kit.env.DB,
      "SELECT COUNT(*) n FROM audit_log WHERE action = 'scanner.reader_paired' AND target_id = ?",
      [id],
    )
  )?.n;

describe('kiosk reader pairing audit', () => {
  it('audits a pairing once, not a replug of the same reader, and a different reader again', async () => {
    const k = await pairKiosk(kit, templateId);
    expect((await beat(k.headers, 'ACR1552U 1')).status).toBe(200);
    expect(await audits(k.id)).toBe(1);
    expect((await beat(k.headers, 'ACR1552U 1')).status).toBe(200);
    expect((await beat(k.headers, null)).status).toBe(200);
    expect((await beat(k.headers, 'ACR1552U 1')).status).toBe(200);
    expect(await audits(k.id)).toBe(1);
    expect((await beat(k.headers, 'ACR1552U 2')).status).toBe(200);
    expect(await audits(k.id)).toBe(2);
  });
});
