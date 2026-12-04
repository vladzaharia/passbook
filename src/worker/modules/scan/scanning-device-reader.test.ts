import { beforeAll, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { defaultNfcReaderSettings } from '../../../shared/contracts/nfc-reader.ts';
import { first, run } from '../../platform/db.ts';
import { typeSwitchFixture } from './device-type-switch-test-fixtures.ts';

const t = typeSwitchFixture();
const { fx, deviceAs, path } = t;
beforeAll(() => t.setup('Readers'));

const epochs = (id: string) =>
  first<{ config_epoch: number; reader_epoch: number; nfc_reader: string | null }>(
    fx.kit.env.DB,
    `SELECT s.config_epoch, d.reader_epoch, d.nfc_reader FROM scanners s
     JOIN scanning_devices d ON d.scanner_id = s.id WHERE s.id = ?`,
    [id],
  );
const view = async (id: string) =>
  (
    (await (await fx.call('GET', `/scanning-sessions/${t.sessionId}`)).json()) as {
      devices: {
        id: string;
        nfcReader?: unknown;
        nfcReaderStatus?: unknown;
        readerEpoch?: number;
      }[];
    }
  ).devices.find((d) => d.id === id);
const patch = (id: string, body: unknown) => fx.call('PATCH', path(id), body);
const forget = (id: string) => fx.call('POST', `${path(id)}/nfc-reader/forget`);

describe('device NFC reader', () => {
  it('defaults by role: Staff device uses a reader, kiosk does not', async () => {
    const staff = await deviceAs('scanner', 'r-default-scan');
    const kiosk = await deviceAs('kiosk', 'r-default-kiosk');
    expect((await view(staff))?.nfcReader).toEqual(defaultNfcReaderSettings('scan'));
    expect((await view(kiosk))?.nfcReader).toEqual(defaultNfcReaderSettings('kiosk'));
    expect(defaultNfcReaderSettings('scan').use).toBe(true);
    expect(defaultNfcReaderSettings('kiosk').use).toBe(false);
  });

  it('PATCH saves the setting and both columns bump config_epoch', async () => {
    const id = await deviceAs('scanner', 'r-patch');
    const before = await epochs(id);
    const next = { use: false, model: 'acr1552u', connection: 'usb' };
    const res = await patch(id, { nfcReader: next });
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await view(id))?.nfcReader).toEqual(next);
    const mid = await epochs(id);
    expect(mid?.config_epoch).toBeGreaterThan(before?.config_epoch ?? 0);
    await run(
      fx.kit.env.DB,
      'UPDATE scanning_devices SET reader_epoch = reader_epoch + 1 WHERE scanner_id = ?',
      [id],
    );
    expect((await epochs(id))?.config_epoch).toBeGreaterThan(mid?.config_epoch ?? 0);
  });

  it('create takes a reader setting on a Staff device', async () => {
    const ok = await fx.call('POST', `/scanning-sessions/${t.sessionId}/devices`, {
      surface: 'phone',
      nfcReader: { use: true, model: 'any', connection: 'bluetooth' },
    });
    expect(ok.status, await ok.clone().text()).toBe(201);
  });

  it('a kiosk refuses the top-level field', async () => {
    const id = await deviceAs('kiosk', 'r-kiosk-top');
    const res = await patch(id, { nfcReader: { use: true, model: 'any', connection: 'auto' } });
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it('status comes from the device report on a Staff device', async () => {
    const id = await deviceAs('scanner', 'r-status');
    expect((await view(id))?.nfcReaderStatus ?? null).toBeNull();
  });

  it('Forget bumps reader_epoch and audits it', async () => {
    const id = await deviceAs('scanner', 'r-forget');
    const before = await epochs(id);
    const res = await forget(id);
    expect(res.status).toBe(204);
    expect((await epochs(id))?.reader_epoch).toBe((before?.reader_epoch ?? 0) + 1);
    expect((await view(id))?.readerEpoch).toBe((before?.reader_epoch ?? 0) + 1);
    const audit = await first<{ n: number }>(
      fx.kit.env.DB,
      "SELECT COUNT(*) n FROM audit_log WHERE action = 'scanner.reader_forgotten' AND target_id = ?",
      [id],
    );
    expect(audit?.n).toBe(1);
  });

  it('Forget on a kiosk works, on an unknown device is 404', async () => {
    const id = await deviceAs('kiosk', 'r-forget-kiosk');
    expect((await forget(id)).status).toBe(204);
    await expectProblem(await forget('nope'), 404, 'SCANNING_DEVICE_NOT_FOUND');
  });

  it('Forget refuses a role with no reader', async () => {
    const id = await deviceAs('customer', 'r-forget-customer');
    await expectProblem(await forget(id), 422, 'NFC_READER_NOT_SUPPORTED');
  });
  it('an API key with scanning:write and scanning:manage can PATCH and Forget; a read key cannot', async () => {
    const id = await deviceAs('scanner', 'r-key');
    fx.fake.bindApiKeys(fx.kit.env, fx.kit.clock);
    const writer = fx.fake.apiKey({
      orgId: fx.kit.org.id,
      scopes: ['scanning:write', 'scanning:manage'] as never,
      mode: 'live',
    });
    const reader = fx.fake.apiKey({
      orgId: fx.kit.org.id,
      scopes: ['scanning:read'] as never,
      mode: 'live',
    });
    const body = { nfcReader: { use: true, model: 'any', connection: 'auto' } };
    expect((await fx.call('PATCH', path(id), body, writer)).status).toBe(200);
    expect((await fx.call('POST', `${path(id)}/nfc-reader/forget`, undefined, writer)).status).toBe(
      204,
    );
    expect((await fx.call('PATCH', path(id), body, reader)).status).toBe(403);
    expect((await fx.call('POST', `${path(id)}/nfc-reader/forget`, undefined, reader)).status).toBe(
      403,
    );
  });
});
