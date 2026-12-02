import { describe, expect, it, vi } from 'vitest';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import type { ScanState } from '../machine/types.ts';
import { consoleCamera, consoleCameraTurn } from './console-camera.ts';

const sessionOf = (surface: 'operator' | 'scanner') =>
  ({ workspace: { device: { effectiveSurface: surface } } }) as unknown as ScanSession;
const op = sessionOf('operator');
const phone = sessionOf('scanner');
// Whether the console is on screen before and after the turn.
const [onC, offC] = [true, false];
const ready = { started: true, block: null, loop: { s: 'ready', since: 0, hint: 0 } } as const;
const at = (camera: ScanState['camera'], over: Partial<ScanState> = {}) =>
  ({ ...ready, camera, ...over }) as ScanState;

describe('consoleCameraTurn', () => {
  it('closes the camera on a switch to the console and opens it on a switch away', () => {
    expect(consoleCameraTurn(offC, onC, at('live'))).toBe('stop');
    expect(consoleCameraTurn(onC, offC, at('off'))).toBe('start');
    expect(consoleCameraTurn(onC, offC, at('live'))).toBe('start');
  });

  it('does not open it when not started, paused or blocked', () => {
    expect(consoleCameraTurn(onC, offC, at('off', { started: false }))).toBeNull();
    expect(
      consoleCameraTurn(onC, offC, at('off', { loop: { s: 'paused', reason: 'hidden' } })),
    ).toBeNull();
    expect(consoleCameraTurn(onC, offC, at('off', { block: 'staff' }))).toBeNull();
  });

  it('leaves the camera alone without a switch, or when a reader replaces it', () => {
    expect(consoleCameraTurn(onC, onC, at('off'))).toBeNull();
    expect(consoleCameraTurn(offC, offC, at('live'))).toBeNull();
    expect(consoleCameraTurn(offC, onC, at('disabled'))).toBeNull();
  });
});

function harness(session: ScanSession, camera: ScanState['camera'] = 'off') {
  const raw = { start: vi.fn(), stop: vi.fn(), choose: vi.fn((_c: string) => undefined) };
  const state = { current: at(camera) };
  const dispatch = vi.fn();
  const gate = consoleCamera(raw, {
    session: () => session,
    state: () => state.current,
    dispatch,
  });
  return { raw, state, dispatch, gate };
}

describe('consoleCamera', () => {
  it('starts on the console only after the tap', () => {
    const { raw, gate } = harness(op);
    gate.camera.start();
    gate.camera.choose('front');
    expect(raw.start).not.toHaveBeenCalled();
    expect(raw.choose).not.toHaveBeenCalled();
    gate.tap();
    gate.camera.start();
    expect(raw.start).toHaveBeenCalledTimes(2);
  });

  it('passes every start through on a handheld', () => {
    const { raw, gate } = harness(phone);
    gate.camera.start();
    expect(raw.start).toHaveBeenCalledOnce();
  });

  it('closes a tapped camera and says it is off', () => {
    const { raw, gate, state, dispatch } = harness(op);
    gate.close();
    expect(raw.stop).not.toHaveBeenCalled();
    gate.tap();
    state.current = at('live');
    gate.close();
    expect(raw.stop).toHaveBeenCalledOnce();
    expect(dispatch).toHaveBeenCalledWith({ type: 'camera', status: 'off' });
    gate.camera.start();
    expect(raw.start).toHaveBeenCalledOnce();
  });

  it('keeps a blocked camera blocked when it closes', () => {
    const { gate, state, dispatch } = harness(op);
    gate.tap();
    state.current = at('blocked');
    gate.close();
    expect(dispatch).not.toHaveBeenCalled();
  });
});
