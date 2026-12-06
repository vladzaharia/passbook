import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { connectNativeReader } from './native-reader.ts';
import { nfcOff, resetNfcPreference, setNfcOn, subscribeNfc } from './nfc-preference.ts';

function app() {
  const sent: Record<string, unknown>[] = [];
  const bridge = {
    postMessage: (s: string) => sent.push(JSON.parse(s)),
    onmessage: null as ((e: { data: string }) => void) | null,
  };
  const client = connectNativeReader(
    {
      read: () => ({ track: 'input-1' }),
      cancelled: vi.fn(),
      unsupported: vi.fn(),
      capabilities: vi.fn(),
      shell: { setTimeout: () => undefined },
    },
    bridge,
  );
  bridge.onmessage?.({ data: JSON.stringify({ version: 2, event: 'ready', capabilities: {} }) });
  return { sent, client };
}

describe('the NFC preference', () => {
  beforeEach(() => {
    localStorage.clear();
    resetNfcPreference();
  });
  afterEach(() => {
    localStorage.clear();
    resetNfcPreference();
  });

  it('is on until the person turns it off, and survives a reload', () => {
    expect(nfcOff()).toBe(false);
    setNfcOn(false);
    expect(nfcOff()).toBe(true);
    resetNfcPreference();
    expect(nfcOff()).toBe(true);
    setNfcOn(true);
    resetNfcPreference();
    expect(nfcOff()).toBe(false);
  });

  it('tells subscribers', () => {
    const seen = vi.fn();
    const off = subscribeNfc(seen);
    setNfcOn(false);
    off();
    setNfcOn(true);
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it('on sends start with the tag formats', () => {
    const { sent, client } = app();
    client?.setTagReading(true);
    client?.start();
    expect(sent.at(-1)).toEqual({ version: 2, op: 'start', formats: ['wallet-vas', 'tag'] });
  });

  it('off sends stop with the same formats, so a page start never restarts it', () => {
    setNfcOn(false);
    const { sent, client } = app();
    client?.setTagReading(true);
    client?.start();
    expect(sent.at(-1)).toEqual({ version: 2, op: 'stop', formats: ['wallet-vas', 'tag'] });
  });
});
