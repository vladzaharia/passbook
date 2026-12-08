import { afterEach, describe, expect, it } from 'vitest';
import { connectNativeReader } from '../input/native-reader.ts';
import { connectPageBridge } from './page-bridge.ts';
import { resetPageShell } from './page-shell.ts';
import { getPowerSnapshot, resetPower, setThermalState } from './thermal-state.ts';

afterEach(() => {
  resetPageShell();
  resetPower();
});

function native() {
  const bridge = {
    postMessage: (_: string) => undefined,
    onmessage: null as ((e: { data: string }) => void) | null,
  };
  const emit = (message: object) =>
    bridge.onmessage?.({ data: JSON.stringify({ version: 2, ...message }) });
  return { bridge, emit, setTimeout: () => undefined };
}

describe('page-level power events', () => {
  it('reach the battery and heat readings with no reader attached', () => {
    const n = native();
    connectPageBridge(n.bridge, { setTimeout: n.setTimeout });
    n.emit({ event: 'ready', features: ['deviceMode', 'power'] });
    n.emit({ event: 'power', pct: 12, charging: false, thermalState: 'slow' });
    expect(getPowerSnapshot()).toEqual({ pct: 12, charging: false, thermalState: 'slow' });
  });

  it('also reach an attached reader, and charging lifts the cap', () => {
    const n = native();
    connectNativeReader(
      {
        read: () => ({ track: 't' }),
        cancelled: () => undefined,
        unsupported: () => undefined,
        tagEnded: () => undefined,
        shell: { setTimeout: n.setTimeout },
      },
      n.bridge,
    );
    n.emit({ event: 'ready', features: ['deviceMode', 'power'] });
    n.emit({ event: 'power', pct: 12, charging: false });
    expect(getPowerSnapshot()).toMatchObject({ pct: 12, charging: false });
    n.emit({ event: 'power', pct: 12, charging: true });
    expect(getPowerSnapshot()).toMatchObject({ pct: 12, charging: true });
  });

  it('are forgotten when the connection goes or reconnects', () => {
    const n = native();
    const bridge = connectPageBridge(n.bridge, { setTimeout: n.setTimeout });
    n.emit({ event: 'ready', features: ['power'] });
    n.emit({ event: 'power', pct: 5, charging: false, thermalState: 'off' });
    bridge?.reconnect(native().bridge);
    expect(getPowerSnapshot()).toEqual({ thermalState: 'nominal' });
    n.emit({ event: 'power', pct: 5, charging: false });
    setThermalState('slow');
    bridge?.dispose();
    expect(getPowerSnapshot()).toEqual({ thermalState: 'nominal' });
  });
});
