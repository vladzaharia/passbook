import { describe, expect, it, vi } from 'vitest';
import { connectNativeReader } from './native-reader.ts';
import { CustomerBrandingOp } from './native-reader-schemas.ts';
import type { ReadResult } from './native-settle.ts';

function setup() {
  const sent: Record<string, unknown>[] = [];
  const bridge = {
    postMessage: (s: string) => sent.push(JSON.parse(s)),
    onmessage: null as ((e: { data: string }) => void) | null,
  };
  const read = vi.fn((): ReadResult | Promise<ReadResult> => ({ track: 'input-1' }));
  const cancelled = vi.fn();
  const unsupported = vi.fn();
  const capabilities = vi.fn();
  const client = connectNativeReader(
    { read, cancelled, unsupported, capabilities, shell: { setTimeout: () => undefined } },
    bridge,
  );
  const event = (message: object) =>
    bridge.onmessage?.({ data: JSON.stringify({ version: 1, ...message }) });
  return { sent, bridge, read, cancelled, unsupported, capabilities, client, event };
}

describe('native scanner adapter', () => {
  it('answers a read with an error when its pending result rejects', async () => {
    const s = setup();
    s.read.mockReturnValueOnce(Promise.reject(new Error('hash')) as never);
    s.event({ event: 'scan', id: 'native-1', source: 'barcode', value: 'A' });
    await vi.waitFor(() =>
      expect(s.sent.at(-1)).toEqual({ version: 1, op: 'result', id: 'native-1', outcome: 'error' }),
    );
  });

  it('keeps leading zeroes and acknowledges only the matching server decision', () => {
    const s = setup();
    s.event({ event: 'scan', id: 'native-1', source: 'barcode', value: '000123' });
    expect(s.read).toHaveBeenCalledWith({ method: 'wedge', code: '000123' });
    expect(s.client?.result('other-input', 'accepted')).toBe(false);
    expect(s.sent.filter((m) => m.op === 'result')).toEqual([]);
    expect(s.client?.result('input-1', 'accepted')).toBe(true);
    expect(s.sent.at(-1)).toEqual({
      version: 1,
      op: 'result',
      id: 'native-1',
      outcome: 'accepted',
    });
    expect(s.client?.result('input-1', 'accepted')).toBe(false);
  });

  it('acknowledges receipt before any verdict, and keeps earlier reads pending', () => {
    const s = setup();
    s.event({ event: 'ready', features: ['scanAck'], capabilities: {} });
    s.read.mockReturnValueOnce({ track: 'input-1' }).mockReturnValueOnce({ track: 'input-2' });
    s.event({ event: 'scan', id: 'native-1', source: 'barcode', value: 'A' });
    expect(s.sent.at(-1)).toEqual({ version: 1, op: 'scanAck', id: 'native-1' });
    s.event({ event: 'scan', id: 'native-2', source: 'barcode', value: 'B' });
    expect(s.sent.at(-1)).toEqual({ version: 1, op: 'scanAck', id: 'native-2' });
    expect(s.sent.filter((m) => m.op === 'result')).toEqual([]);
    expect(s.cancelled).not.toHaveBeenCalled();
    expect(s.client?.result('input-1', 'accepted')).toBe(true);
    expect(s.sent.at(-1)).toMatchObject({ op: 'result', id: 'native-1' });
    expect(s.client?.result('input-2', 'rejected')).toBe(true);
  });

  it('acknowledges a scan the page refuses, then reports the error', () => {
    const s = setup();
    s.event({ event: 'ready', features: ['scanAck'], capabilities: {} });
    s.read.mockReturnValueOnce({ error: true });
    s.event({ event: 'scan', id: 'native-3', source: 'barcode', value: 'C' });
    expect(s.sent.slice(-2)).toEqual([
      { version: 1, op: 'scanAck', id: 'native-3' },
      { version: 1, op: 'result', id: 'native-3', outcome: 'error' },
    ]);
  });

  it('sends no ack to an app that did not advertise scanAck', () => {
    const s = setup();
    s.event({ event: 'ready', capabilities: {} });
    s.event({ event: 'scan', id: 'native-5', source: 'barcode', value: 'D' });
    expect(s.sent.filter((m) => m.op === 'scanAck')).toEqual([]);
    s.event({ event: 'ready', features: ['other'], capabilities: {} });
    s.event({ event: 'scan', id: 'native-6', source: 'barcode', value: 'E' });
    expect(s.sent.filter((m) => m.op === 'scanAck')).toEqual([]);
  });

  it('keeps the capability snapshot when the app sends features beside it', () => {
    const s = setup();
    s.event({ event: 'ready', features: ['scanAck'], capabilities: { platform: 'android' } });
    expect(s.capabilities).toHaveBeenCalledWith({ platform: 'android' });
  });

  it('does not acknowledge a malformed scan', () => {
    const s = setup();
    s.event({ event: 'ready', features: ['scanAck'], capabilities: {} });
    s.event({ event: 'scan', id: 'native-4', source: 'barcode' });
    expect(s.sent.filter((m) => m.op === 'scanAck')).toEqual([]);
  });

  it('starts native hardware when the scan session starts', () => {
    const s = setup();
    s.client?.start();
    expect(s.sent.at(-1)).toEqual({ version: 1, op: 'start' });
  });

  it('forwards generic accessory statuses without weakening native scan acknowledgements', () => {
    const s = setup();
    expect(s.client?.customerStatus('checking', 'camera-1')).toBe(false);
    s.event({
      event: 'ready',
      capabilities: {
        customerDisplay: { supported: true, available: true, active: true },
      },
    });
    expect(s.sent.at(-1)).toEqual({
      version: 1,
      op: 'customerStatus',
      status: 'checking',
    });
    expect(s.client?.customerStatus('checking', 'camera-1')).toBe(false);
    expect(s.client?.customerStatus('accepted', 'camera-1')).toBe(true);
    expect(s.sent.at(-1)).toEqual({
      version: 1,
      op: 'customerStatus',
      status: 'accepted',
    });
    expect(s.client?.customerStatus('ready')).toBe(false);
    expect(s.client?.result('camera-1', 'accepted')).toBe(false);
  });

  it('does not send customer display commands on Android or unsupported iOS', () => {
    const s = setup();
    s.event({
      event: 'ready',
      capabilities: {
        customerDisplay: { supported: false, available: false, active: false },
      },
    });
    expect(s.client?.customerStatus('checking', 'web-1')).toBe(false);
    expect(s.sent.filter((message) => message.op === 'customerStatus')).toEqual([]);
  });

  it('sends only validated display branding when the accessory is available', () => {
    const s = setup();
    const branding = {
      name: 'Northwind',
      accent: '#0f766e',
      logoSha: 'a'.repeat(64),
    };
    expect(s.client?.customerBranding(branding)).toBe(false);
    s.event({
      event: 'ready',
      capabilities: {
        customerDisplay: { supported: true, available: true, active: true },
      },
    });
    expect(s.sent.at(-1)).toEqual({
      version: 1,
      op: 'customerBranding',
      branding,
      sound: false,
    });
    expect(s.client?.customerBranding({ ...branding, holder: 'Private pass data' })).toBe(false);
    expect(s.sent.at(-1)).toEqual({
      version: 1,
      op: 'customerBranding',
      branding,
      sound: false,
    });
  });
  it('sends the Screen sound setting as an explicit boolean on every branding update', () => {
    const s = setup();
    const branding = { name: 'Northwind', accent: null, logoSha: null };
    s.event({
      event: 'ready',
      capabilities: { customerDisplay: { supported: true, available: true, active: true } },
    });
    expect(s.client?.customerBranding(branding, true)).toBe(true);
    expect(s.sent.at(-1)).toMatchObject({ op: 'customerBranding', sound: true });
    expect(s.client?.customerBranding(branding, false)).toBe(true);
    expect(s.sent.at(-1)).toMatchObject({ op: 'customerBranding', sound: false });
  });
  it('sends the org zone at the top level of the op, and a change resends', () => {
    const s = setup();
    const branding = { name: 'Northwind', accent: null, logoSha: null };
    s.event({
      event: 'ready',
      capabilities: { customerDisplay: { supported: true, available: true, active: true } },
    });
    expect(s.client?.customerBranding(branding, false, 'Asia/Tokyo')).toBe(true);
    const op = s.sent.at(-1) as Record<string, unknown>;
    expect(op).toMatchObject({ op: 'customerBranding', timeZone: 'Asia/Tokyo' });
    expect(CustomerBrandingOp.safeParse(op).success).toBe(true);
    expect(Object.keys(op.branding as object).sort()).toEqual(['accent', 'logoSha', 'name']);
    expect(s.client?.customerBranding(branding, false, 'Asia/Tokyo')).toBe(false);
    expect(s.client?.customerBranding(branding, false, 'America/Chicago')).toBe(true);
    expect(s.sent.at(-1)).toMatchObject({ timeZone: 'America/Chicago' });
  });
  it('omits the zone when none is given or it is not a short string', () => {
    const s = setup();
    const branding = { name: 'Northwind', accent: null, logoSha: null };
    s.event({
      event: 'ready',
      capabilities: { customerDisplay: { supported: true, available: true, active: true } },
    });
    expect(s.client?.customerBranding(branding)).toBe(true);
    expect('timeZone' in (s.sent.at(-1) as object)).toBe(false);
    expect(s.client?.customerBranding(branding, false, 'x'.repeat(65))).toBe(false);
    expect('timeZone' in (s.sent.at(-1) as object)).toBe(false);
  });
  it('reads an op with and without the zone, and one with extra top-level keys', () => {
    const branding = { name: 'N', accent: null, logoSha: null };
    expect(CustomerBrandingOp.safeParse({ op: 'customerBranding', branding }).success).toBe(true);
    expect(
      CustomerBrandingOp.safeParse({
        op: 'customerBranding',
        branding,
        timeZone: 'Asia/Tokyo',
        later: 1,
      }).success,
    ).toBe(true);
    expect(
      CustomerBrandingOp.safeParse({
        op: 'customerBranding',
        branding: { ...branding, timeZone: 'Asia/Tokyo' },
      }).success,
    ).toBe(false);
  });
  it('reports capabilities and preserves NFC as a distinct scan method', () => {
    const s = setup();
    const capabilities = { nfc: { ndefAvailable: true }, vas: { available: false } };
    s.event({ event: 'ready', capabilities });
    s.event({ event: 'scan', id: 'native-nfc', source: 'barcode', method: 'nfc', value: '123' });
    expect(s.capabilities).toHaveBeenCalledWith(capabilities);
    expect(s.read).toHaveBeenCalledWith({ method: 'nfc', code: '123' });
    s.client?.readNfc();
    expect(s.sent.at(-1)).toEqual({ version: 1, op: 'nfcRead' });
  });

  it.each(['timeout', 'cancelled'])('ignores late acceptance after %s', (event) => {
    const s = setup();
    s.event({ event: 'scan', id: 'native-1', source: 'barcode', value: '000123' });
    s.event({ event });
    expect(s.cancelled).toHaveBeenCalledWith('input-1');
    expect(s.client?.result('input-1', 'accepted')).toBe(false);
  });

  it('routes a Wallet barcode independently of a raw VAS response and cancels only the barcode', () => {
    const s = setup();
    s.event({ event: 'scan', id: 'wallet', source: 'barcode', value: 'PB-1234' });
    s.event({ event: 'scan', id: 'vas', source: 'apple-vas', cryptogram: 'ciphertext' });
    expect(s.read).toHaveBeenCalledExactlyOnceWith({ method: 'wedge', code: 'PB-1234' });
    expect(s.unsupported).toHaveBeenCalledOnce();
    s.event({ event: 'cancelled' });
    expect(s.cancelled).toHaveBeenCalledExactlyOnceWith('input-1');
    expect(s.client?.result('input-1', 'accepted')).toBe(false);
  });

  it('refuses raw VAS and malformed or wrong-version inputs', () => {
    const s = setup();
    s.event({ event: 'scan', id: 'native-2', source: 'apple-vas', cryptogram: 'ciphertext' });
    expect(s.read).not.toHaveBeenCalled();
    expect(s.unsupported).toHaveBeenCalledOnce();
    expect(s.sent.at(-1)).toMatchObject({ op: 'result', outcome: 'error' });
    s.event({ event: 'scan', id: 1, source: 'barcode', value: 'value' });
    s.event({ version: 2, event: 'scan', id: 'native-3', source: 'barcode', value: 'value' });
    expect(s.read).not.toHaveBeenCalled();
    s.client?.dispose();
    // Detached: the page bridge keeps its handler, and a scan reaches no reader.
    expect(s.bridge.onmessage).not.toBeNull();
    s.event({ event: 'scan', id: 'native-4', source: 'barcode', value: 'value' });
    expect(s.read).not.toHaveBeenCalled();
  });
});
