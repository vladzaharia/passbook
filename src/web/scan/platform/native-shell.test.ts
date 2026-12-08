import { afterEach, describe, expect, it, vi } from 'vitest';
import { connectNativeReader } from '../input/native-reader.ts';
import { resetPageShell } from './page-shell.ts';

afterEach(resetPageShell);

function setup(hooks: Parameters<typeof connectNativeReader>[0]['shell'] = {}) {
  const sent: Record<string, unknown>[] = [];
  const bridge = {
    postMessage: (s: string) => sent.push(JSON.parse(s)),
    onmessage: null as ((e: { data: string }) => void) | null,
  };
  const client = connectNativeReader(
    { read: () => ({ error: true }), cancelled: vi.fn(), unsupported: vi.fn(), shell: hooks },
    bridge,
  );
  if (!client) throw new Error('no bridge');
  const emit = (message: object, version: 1 | 2 = 2) =>
    bridge.onmessage?.({ data: JSON.stringify({ version, ...message }) });
  const ready = (features?: string[]) =>
    emit({ event: 'ready', ...(features ? { features } : {}), capabilities: {} });
  const ops = (op: string) => sent.filter((m) => m.op === op);
  return { sent, client, emit, ready, ops };
}

afterEach(() => vi.restoreAllMocks());

describe('native shell', () => {
  it('lists the shell features in hello', () => {
    const { sent } = setup();
    expect(sent[0]?.features).toEqual(
      expect.arrayContaining([
        'nativeSignIn',
        'shell',
        'crashReports',
        'lockTask',
        'deviceMode',
        'brightness',
        'inputs',
      ]),
    );
    expect(sent[0]?.features).not.toContain('insets');
  });

  it('sends nothing and answers unsupported when the app did not advertise', async () => {
    const { client, ready, sent } = setup();
    ready(['scanAck']);
    const before = sent.length;
    expect(await client.shell.openSettings('camera')).toEqual({ ok: false, code: 'UNSUPPORTED' });
    expect(await client.shell.openWindow('admin', '/admin')).toEqual({
      ok: false,
      code: 'UNSUPPORTED',
    });
    expect(await client.shell.lockTask(true)).toEqual({ ok: false, code: 'UNSUPPORTED' });
    expect(await client.shell.signIn('/scan')).toEqual({ ok: false, outcome: 'unsupported' });
    client.shell.crashReportsAck(['a']);
    expect(sent.length).toBe(before);
  });

  it('is unsupported before ready and on a v1 app', async () => {
    const { client, emit, sent } = setup();
    expect(await client.shell.lockTask(true)).toEqual({ ok: false, code: 'UNSUPPORTED' });
    emit({ event: 'ready', features: ['lockTask'], capabilities: {} }, 1);
    const before = sent.length;
    expect(await client.shell.lockTask(true)).toEqual({ ok: false, code: 'UNSUPPORTED' });
    expect(sent.length).toBe(before);
  });

  it('openSettings and openWindow round-trip through shellResult', async () => {
    const { client, ready, emit, ops } = setup();
    ready(['shell']);
    const settings = client.shell.openSettings('nfc');
    const op = ops('openSettings')[0] as { id: string; target: string; version: number };
    expect(op).toMatchObject({ version: 2, target: 'nfc' });
    emit({ event: 'shellResult', id: op.id, ok: true });
    expect(await settings).toEqual({ ok: true });

    const win = client.shell.openWindow('customer', '/scan?customer-display=1');
    const w = ops('openWindow')[0] as { id: string };
    emit({ event: 'shellResult', id: w.id, ok: false, code: 'NO_WINDOW' });
    expect(await win).toEqual({ ok: false, code: 'NO_WINDOW' });
  });

  it('refuses a path the contract refuses without sending it', async () => {
    const { client, ready, ops } = setup();
    ready(['shell']);
    expect(await client.shell.openWindow('admin', '/auth/login')).toEqual({
      ok: false,
      code: 'PATH_REFUSED',
    });
    expect(await client.shell.openWindow('admin', 'https://evil.example')).toEqual({
      ok: false,
      code: 'PATH_REFUSED',
    });
    expect(ops('openWindow')).toHaveLength(0);
  });

  it('lockTask resolves on the matching event only', async () => {
    const { client, ready, emit, ops } = setup();
    ready(['lockTask']);
    const p = client.shell.lockTask(true);
    const op = ops('lockTask')[0] as { id: string; on: boolean };
    expect(op.on).toBe(true);
    emit({ event: 'lockTask', id: 'other', on: true, ok: true });
    emit({ event: 'lockTask', id: op.id, on: true, ok: false, code: 'NOT_PERMITTED' });
    expect(await p).toEqual({ ok: false, code: 'NOT_PERMITTED' });
  });

  it('signIn sends next and flags, and resolves on signInEnded', async () => {
    const { client, ready, emit, ops } = setup();
    ready(['nativeSignIn']);
    const p = client.shell.signIn('/scan/staff', { stepUp: true, prompt: 'login' });
    const op = ops('signIn')[0] as { id: string };
    expect(op).toMatchObject({ next: '/scan/staff', stepUp: true, prompt: 'login' });
    emit({ event: 'signInEnded', id: op.id, outcome: 'failed', code: 'NO_BROWSER' });
    expect(await p).toEqual({ ok: false, outcome: 'failed', code: 'NO_BROWSER' });
  });

  it('never forwards a setup code fragment to the shell', async () => {
    const { client, ready, ops } = setup();
    ready(['nativeSignIn', 'shell']);
    void client.shell.signIn('/account/badges/setup?badge=b1#setupCode=ABCD-1234');
    void client.shell.openWindow('admin', '/x#setupCode=ABCD-1234');
    expect(JSON.stringify(ops('signIn'))).not.toMatch(/ABCD|#/);
    expect(JSON.stringify(ops('openWindow'))).not.toMatch(/ABCD|#/);
  });

  it('refuses an unsafe signIn next', async () => {
    const { client, ready, ops } = setup();
    ready(['nativeSignIn']);
    expect(await client.shell.signIn('//evil.example')).toEqual({ ok: false, outcome: 'failed' });
    expect(ops('signIn')).toHaveLength(0);
  });

  it('times out an op the app never answers, and ends pending ops on a new ready', async () => {
    vi.useFakeTimers();
    try {
      const { client, ready } = setup();
      ready(['shell', 'lockTask']);
      const slow = client.shell.openSettings('app');
      vi.advanceTimersByTime(15_000);
      expect(await slow).toEqual({ ok: false, code: 'TIMEOUT' });
      const gone = client.shell.lockTask(false);
      ready(['shell']);
      expect(await gone).toEqual({ ok: false, code: 'TIMEOUT' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('forwards crash reports and acknowledges ids only when advertised', () => {
    const crashReports = vi.fn();
    const { client, ready, emit, ops } = setup({ crashReports });
    const report = { id: 'c1', kind: 'crash', at: 1, appVersion: '1.0', os: 'a14', detail: 'x' };
    ready(['crashReports']);
    emit({ event: 'crashReports', reports: [report] });
    expect(crashReports).toHaveBeenCalledWith([report]);
    client.shell.crashReportsAck(['c1']);
    expect(ops('crashReportsAck')[0]).toMatchObject({ ids: ['c1'] });
  });

  it('sends the inputs op only to an app that advertised it', () => {
    const { client, ready, ops } = setup();
    const switches = { barcode: 'auto', nfc: 'off', nfcExternal: 'auto' } as const;
    ready(['shell']);
    expect(client.shell.inputs(switches)).toBe(false);
    expect(ops('inputs')).toHaveLength(0);
    ready(['inputs']);
    expect(client.shell.inputs(switches)).toBe(true);
    expect(ops('inputs')[0]).toMatchObject({ op: 'inputs', ...switches });
  });

  it('hands device-mode, lock and power events to the deviceMode hook', () => {
    const deviceMode = vi.fn();
    const { ready, emit } = setup({ deviceMode });
    ready(['deviceMode', 'power']);
    emit({ event: 'lockChanged', lock: 'guided', lockSupport: 'auto' });
    emit({ event: 'power', pct: 80, charging: true });
    expect(deviceMode).toHaveBeenCalledTimes(2);
    expect(deviceMode.mock.calls[0]?.[0]).toMatchObject({ event: 'lockChanged', lock: 'guided' });
    expect(deviceMode.mock.calls[1]?.[0]).toMatchObject({ event: 'power', pct: 80 });
  });

  it('hands the thermal state on a power event to the hook', () => {
    const deviceMode = vi.fn();
    const { ready, emit } = setup({ deviceMode });
    ready(['deviceMode', 'power']);
    emit({ event: 'power', pct: 80, charging: false, thermalState: 'slow' });
    emit({ event: 'power', pct: 80, charging: false, thermalState: 'hot' });
    expect(deviceMode).toHaveBeenCalledTimes(1);
    expect(deviceMode.mock.calls[0]?.[0]).toMatchObject({ thermalState: 'slow' });
  });

  it('hands a power event without a battery reading to the hook, pct unknown', () => {
    const deviceMode = vi.fn();
    const { ready, emit } = setup({ deviceMode });
    ready(['deviceMode', 'power']);
    emit({ event: 'power', thermalState: 'off' });
    expect(deviceMode).toHaveBeenCalledTimes(1);
    expect(deviceMode.mock.calls[0]?.[0]).toMatchObject({ thermalState: 'off' });
    expect(deviceMode.mock.calls[0]?.[0]).not.toHaveProperty('pct');
  });

  it('logs a code and ignores malformed or unadvertised shell events', () => {
    const crashReports = vi.fn();
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { ready, emit } = setup({ crashReports });
    ready(['crashReports']);
    emit({ event: 'crashReports', reports: [{ id: 'c1' }] });
    emit({ event: 'insets', top: 1 });
    emit({ event: 'lockTask', id: 'x', on: true, ok: true });
    expect(crashReports).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith('scan.native_shell_malformed');
    expect(error).toHaveBeenCalledWith('scan.native_shell_unadvertised');
    for (const call of error.mock.calls) expect(call).toHaveLength(1);
  });

  it('applies the insets event to the CSS variables', () => {
    const { ready, emit } = setup();
    ready(['insets']);
    emit({ event: 'insets', top: 24, right: 0, bottom: 34, left: 8, ime: 300 });
    const style = document.documentElement.style;
    expect(style.getPropertyValue('--native-inset-top')).toBe('24px');
    expect(style.getPropertyValue('--native-inset-left')).toBe('8px');
    expect(style.getPropertyValue('--native-inset-bottom')).toBe('34px');
    expect(style.getPropertyValue('--native-ime')).toBe('300px');
  });

  it('ignores insets when the app did not advertise them', () => {
    const { ready, emit } = setup();
    ready([]);
    emit({ event: 'insets', top: 99, right: 0, bottom: 0, left: 0, ime: 0 });
    expect(document.documentElement.style.getPropertyValue('--native-inset-top')).not.toBe('99px');
  });

  it('clears the inset variables when a new ready drops insets', () => {
    const { ready, emit } = setup();
    ready(['insets']);
    emit({ event: 'insets', top: 24, right: 0, bottom: 34, left: 8, ime: 300 });
    ready([]);
    expect(document.documentElement.style.getPropertyValue('--native-inset-top')).toBe('');
  });

  it('keeps the shell features when capabilities omits features', async () => {
    const { client, ready, emit, ops } = setup();
    ready(['lockTask']);
    emit({ event: 'capabilities', capabilities: {} });
    void client.shell.lockTask(true);
    expect(ops('lockTask')).toHaveLength(1);
  });

  it('signIn ignores another event type with its id, and a second start joins the first', async () => {
    const { client, ready, emit, ops } = setup();
    ready(['nativeSignIn', 'shell']);
    const p = client.shell.signIn('/scan/staff');
    expect(client.shell.signIn('/scan/staff')).toBe(p);
    expect(ops('signIn')).toHaveLength(1);
    const id = (ops('signIn')[0] as { id: string }).id;
    emit({ event: 'shellResult', id, ok: true });
    emit({ event: 'signInEnded', id, outcome: 'cancelled' });
    expect(await p).toEqual({ ok: false, outcome: 'cancelled' });
  });

  it('signIn times out as failed', async () => {
    const timers: (() => void)[] = [];
    const { client, ready } = setup({ setTimeout: (fn) => timers.push(fn) });
    ready(['nativeSignIn']);
    const p = client.shell.signIn('/scan/staff');
    for (const fire of timers.splice(0)) fire();
    expect(await p).toEqual({ ok: false, outcome: 'failed' });
  });

  it('resends hello twice, waits once more, then stops; ready stops it', () => {
    const timers: (() => void)[] = [];
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const a = setup({ setTimeout: (fn) => timers.push(fn) });
    expect(a.ops('hello')).toHaveLength(1);
    timers.shift()?.();
    expect(a.ops('hello')).toHaveLength(2);
    timers.shift()?.();
    expect(a.ops('hello')).toHaveLength(3);
    expect(log).not.toHaveBeenCalled();
    timers.shift()?.();
    expect(log).toHaveBeenCalledTimes(1);
    expect(timers).toHaveLength(0);
    expect(a.ops('hello')).toHaveLength(3);
    const b = setup({ setTimeout: (fn) => timers.push(fn) });
    b.ready([]);
    timers.shift()?.();
    expect(b.ops('hello')).toHaveLength(1);
  });

  it('a ready answering a retried hello keeps work begun since the first ready', async () => {
    const timers: (() => void)[] = [];
    const { client, ready, emit, ops } = setup({ setTimeout: (fn) => timers.push(fn) });
    timers.shift()?.();
    expect(ops('hello')).toHaveLength(2);
    ready(['nativeSignIn']);
    let settled = false;
    const p = client.shell.signIn('/scan/staff').then((r) => {
      settled = true;
      return r;
    });
    ready(['nativeSignIn']);
    await Promise.resolve();
    expect(settled).toBe(false);
    const id = (ops('signIn')[0] as { id: string }).id;
    emit({ event: 'signInEnded', id, outcome: 'cancelled' });
    expect(await p).toEqual({ ok: false, outcome: 'cancelled' });
  });

  it('a ready beyond the hellos sent starts a new session', async () => {
    const { client, ready } = setup({ setTimeout: () => undefined });
    ready(['nativeSignIn']);
    const p = client.shell.signIn('/scan/staff');
    ready(['nativeSignIn']);
    expect(await p).toEqual({ ok: false, outcome: 'failed' });
  });

  it('logs a code for a signInEnded after the sign-in timed out', async () => {
    const timers: (() => void)[] = [];
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { client, ready, emit, ops } = setup({ setTimeout: (fn) => timers.push(fn) });
    ready(['nativeSignIn']);
    const p = client.shell.signIn('/scan/staff');
    const id = (ops('signIn')[0] as { id: string }).id;
    for (const fire of timers.splice(0)) fire();
    await p;
    emit({ event: 'signInEnded', id, outcome: 'cancelled' });
    expect(log).toHaveBeenCalledWith('scan.native_shell_late_result');
  });
});

describe('device mode hint', () => {
  it('sends the hint with an id once the app advertised deviceMode', () => {
    const { client, ready, ops } = setup();
    ready(['deviceMode']);
    expect(client.shell.deviceModeHint()).toBe(true);
    expect(ops('deviceMode')).toHaveLength(1);
    expect(ops('deviceMode')[0]).toMatchObject({ op: 'deviceMode', id: expect.any(String) });
  });

  it('sends nothing when the app did not advertise deviceMode', () => {
    const { client, ready, sent } = setup();
    ready(['scanAck']);
    const before = sent.length;
    expect(client.shell.deviceModeHint()).toBe(false);
    expect(sent.length).toBe(before);
  });

  describe('brightness', () => {
    it('tells the page on every ready', () => {
      const featuresChanged = vi.fn();
      const { ready } = setup({ featuresChanged });
      ready(['brightness']);
      ready(['brightness']);
      expect(featuresChanged).toHaveBeenCalledTimes(2);
    });

    it('drops an iOS result for a non-brightness op', async () => {
      const { client, ready, emit, ops } = setup();
      ready(['brightness']);
      const result = client.shell.brightness(0.3, 0);
      emit({ event: 'shellResult', id: 'shell-999', ok: false, code: 'NOT_PERMITTED' });
      emit({ event: 'shellResult', id: ops('brightness')[0]?.id, ok: true });
      expect(await result).toEqual({ ok: true });
    });

    it('sends the op with no rampMs at 0 and keeps it fire and forget', async () => {
      const { client, ready, emit, ops } = setup();
      ready(['shell', 'brightness']);
      const first = client.shell.brightness(0.5, 600);
      const second = client.shell.brightness(null);
      expect(ops('brightness').map(({ id, ...rest }) => rest)).toEqual([
        { version: 2, op: 'brightness', level: 0.5, rampMs: 600 },
        { version: 2, op: 'brightness', level: null },
      ]);
      for (const m of ops('brightness')) emit({ event: 'shellResult', id: m.id, ok: true });
      expect(await first).toEqual({ ok: true });
      expect(await second).toEqual({ ok: true });
    });

    it('answers unsupported and sends nothing when not listed', async () => {
      const { client, ready, sent } = setup();
      ready(['shell']);
      const before = sent.length;
      expect(await client.shell.brightness(0.5, 0)).toEqual({ ok: false, code: 'UNSUPPORTED' });
      expect(sent.length).toBe(before);
    });

    it('resolves the reply of an iOS shell that lists brightness but not shell', async () => {
      const { client, ready, emit, ops } = setup();
      ready(['brightness', 'deviceMode']);
      const result = client.shell.brightness(0.3, 0);
      emit({ event: 'shellResult', id: ops('brightness')[0]?.id, ok: false, code: 'UNSUPPORTED' });
      expect(await result).toEqual({ ok: false, code: 'UNSUPPORTED' });
    });
  });
});
