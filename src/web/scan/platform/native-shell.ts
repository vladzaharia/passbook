import {
  type CrashReport,
  type NativeShellEvent,
  NativeShellEventSchema,
  type NativeShellFeature,
  NativeShellOpSchema,
} from '../../../shared/contracts/native-shell.ts';
import { safeNextPath } from '../../../shared/next.ts';
import { acceptsShellResult } from '../../../shared/screen-brightness.ts';
import { applyNativeInsets, clearNativeInsets, type NativeInsets } from './native-insets.ts';
import { logNativeCode } from './native-shell-log.ts';

/**
 * Features this page lists in the hello. `insets` stays off until NX7a/NX8 add the CSS that reads
 * `--native-inset-*`: listing it makes Android drop its own padding and keyboard lift.
 */
export const PAGE_SHELL_FEATURES: readonly NativeShellFeature[] = [
  'nativeSignIn',
  'shell',
  'crashReports',
  'lockTask',
  'deviceMode',
  'brightness',
  'inputs',
];

export type ShellCode =
  | 'UNSUPPORTED'
  | 'NO_TARGET'
  | 'PATH_REFUSED'
  | 'NO_WINDOW'
  | 'NOT_PERMITTED'
  | 'TIMEOUT';
export type ShellResult = { ok: true } | { ok: false; code: ShellCode };
/** A successful sign-in navigates the page, so it never resolves `ok`. */
export type SignInResult = {
  ok: false;
  outcome: 'unsupported' | 'cancelled' | 'failed' | 'unavailable';
  code?: 'NO_BROWSER' | 'STATE_MISMATCH' | 'LINK_UNVERIFIED';
};

const EVENT_FEATURE: Record<string, NativeShellFeature> = {
  signInEnded: 'nativeSignIn',
  shellResult: 'shell',
  insets: 'insets',
  crashReports: 'crashReports',
  lockTask: 'lockTask',
  deviceMode: 'deviceMode',
  lockChanged: 'deviceMode',
  power: 'power',
};
const OP_TIMEOUT_MS = 15_000;
const SIGN_IN_TIMEOUT_MS = 10 * 60_000;
const UNSUPPORTED: ShellResult = { ok: false, code: 'UNSUPPORTED' };

export interface NativeShellHooks {
  crashReports?(reports: CrashReport[]): void;
  /** Device-mode, lock and power events (NX0d); the shell decides, the page only shows them. */
  deviceMode?(
    event: Extract<NativeShellEvent, { event: 'deviceMode' | 'lockChanged' | 'power' }>,
  ): void;
  insets?(insets: NativeInsets): void;
  /** Each `ready` or `capabilities`: the shell may have reset its state (a new document), so resend what the page holds. */
  featuresChanged?(): void;
  /** Prefix of every op id this shell sends; a result under another prefix is another connection's. */
  idPrefix?: string;
  setTimeout?: (fn: () => void, ms: number) => unknown;
}

/** The staff app's shell ops. An op the app did not advertise sends nothing and answers `UNSUPPORTED`. */
export function createNativeShell(send: (message: object) => void, hooks: NativeShellHooks = {}) {
  let features = new Set<string>();
  let seq = 0;
  let signingIn: Promise<SignInResult> | null = null;
  const pending = new Map<string, (event: Record<string, unknown> | null) => void>();
  /** The op each pending id belongs to: iOS lists no `shell`, so a brightness result is taken on its own feature. */
  const pendingOps = new Map<string, string>();
  const prefix = hooks.idPrefix ?? '';
  const timer = hooks.setTimeout ?? ((fn, ms) => setTimeout(fn, ms));

  const request = <T>(
    message: Record<string, unknown>,
    done: (event: Record<string, unknown> | null) => T,
    timeoutMs: number | null = OP_TIMEOUT_MS,
  ): Promise<T> =>
    new Promise((resolve) => {
      const id = `${prefix}${message.op === 'signIn' ? 'signin' : 'shell'}-${++seq}`;
      const finish = (event: Record<string, unknown> | null) => {
        if (!pending.delete(id)) return;
        pendingOps.delete(id);
        resolve(done(event));
      };
      pending.set(id, finish);
      pendingOps.set(id, String(message.op));
      if (timeoutMs !== null) timer(() => finish(null), timeoutMs);
      send({ ...message, id });
    });
  const gated = (feature: NativeShellFeature, message: Record<string, unknown>) => {
    if (!features.has(feature)) return null;
    // A path that names the setup key loses its fragment here, so the shell never receives a code.
    const clean = { ...message };
    for (const key of ['next', 'path']) {
      const value = clean[key];
      if (typeof value === 'string') clean[key] = safeNextPath(value) ?? value;
    }
    // A path the contract refuses never leaves the page.
    return NativeShellOpSchema.safeParse({ id: 'x', ...clean }).success ? clean : false;
  };
  const shellResult = (event: Record<string, unknown> | null): ShellResult =>
    event === null
      ? { ok: false, code: 'TIMEOUT' }
      : event.ok === true
        ? { ok: true }
        : { ok: false, code: (event.code as ShellCode | undefined) ?? 'UNSUPPORTED' };
  const run = (feature: NativeShellFeature, message: Record<string, unknown>) => {
    const checked = gated(feature, message);
    if (checked === null) return Promise.resolve(UNSUPPORTED);
    if (checked === false) return Promise.resolve<ShellResult>({ ok: false, code: 'PATH_REFUSED' });
    return request(checked, shellResult);
  };

  return {
    /** The app's `features` from `ready` or `capabilities`; anything unlisted stays off. */
    setFeatures(list: unknown) {
      features = new Set(Array.isArray(list) ? list.filter((f) => typeof f === 'string') : []);
      if (!features.has('insets') && !hooks.insets) clearNativeInsets();
      hooks.featuresChanged?.();
    },
    has: (feature: NativeShellFeature) => features.has(feature),
    /** Ends every op still waiting, as the app that took them is gone (new `ready`). */
    clear() {
      for (const finish of [...pending.values()]) finish(null);
      if (!hooks.insets) clearNativeInsets();
    },
    signIn(next: string, options: { stepUp?: true; prompt?: 'login' } = {}): Promise<SignInResult> {
      const message = { op: 'signIn', next, ...options };
      const checked = gated('nativeSignIn', message);
      if (checked === null) return Promise.resolve({ ok: false, outcome: 'unsupported' });
      if (checked === false) return Promise.resolve({ ok: false, outcome: 'failed' });
      if (signingIn) return signingIn;
      const started = request(
        checked,
        (event): SignInResult => {
          signingIn = null;
          return event === null
            ? { ok: false, outcome: 'failed' }
            : ({
                ok: false,
                outcome: event.outcome,
                ...(event.code ? { code: event.code } : {}),
              } as SignInResult);
        },
        SIGN_IN_TIMEOUT_MS, // the person may take minutes in the system sheet
      );
      signingIn = started;
      return started;
    },
    openSettings: (target: 'app' | 'shell' | 'camera' | 'bluetooth' | 'nfc') =>
      run('shell', { op: 'openSettings', target }),
    openWindow: (kind: 'admin' | 'customer', path: string) =>
      run('shell', { op: 'openWindow', kind, path }),
    lockTask: (on: boolean) => run('lockTask', { op: 'lockTask', on }),
    /** Fire and forget: the caller falls back to the overlay on `latchesOverlay(result)`. Absent `rampMs` means 0. */
    brightness: (level: number | null, rampMs = 0) =>
      run('brightness', { op: 'brightness', level, ...(rampMs > 0 ? { rampMs } : {}) }),
    /** Asks the shell to re-read its device type now; it answers with a `deviceMode` event echoing the id. False when not advertised. */
    deviceModeHint(): boolean {
      if (!features.has('deviceMode')) return false;
      send({ op: 'deviceMode', id: `${prefix}shell-${++seq}` });
      return true;
    },
    /** Which inputs the app arms: fire and forget, and only to an app that advertised `inputs`. False when not sent. */
    inputs(switches: {
      barcode: 'auto' | 'off';
      nfc: 'auto' | 'off';
      nfcExternal: 'auto' | 'off';
    }) {
      if (!features.has('inputs')) return false;
      send({ op: 'inputs', ...switches });
      return true;
    },
    crashReportsAck(ids: string[]) {
      if (!features.has('crashReports') || ids.length === 0) return;
      send({ op: 'crashReportsAck', ids: ids.slice(0, 20) });
    },
    /** True when the message was a shell event, handled or refused. Malformed ones log a code only. */
    handle(message: Record<string, unknown>): boolean {
      const feature = typeof message.event === 'string' ? EVENT_FEATURE[message.event] : undefined;
      if (!feature) return false;
      if (
        (message.event === 'shellResult' || message.event === 'signInEnded') &&
        !String(message.id).startsWith(prefix)
      ) {
        logNativeCode('scan.native_shell_late_result');
        return true;
      }
      const listed =
        message.event === 'shellResult'
          ? acceptsShellResult(features, pendingOps.get(String(message.id)) ?? '')
          : features.has(feature);
      if (!listed) {
        logNativeCode('scan.native_shell_unadvertised');
        return true;
      }
      const parsed = NativeShellEventSchema.safeParse(message);
      if (!parsed.success) {
        logNativeCode('scan.native_shell_malformed');
        return true;
      }
      const event = parsed.data;
      if (event.event === 'insets') (hooks.insets ?? applyNativeInsets)(event);
      else if (event.event === 'crashReports') hooks.crashReports?.(event.reports);
      else if (
        event.event === 'deviceMode' ||
        event.event === 'lockChanged' ||
        event.event === 'power'
      )
        hooks.deviceMode?.(event);
      // An id answers only with its own kind of event.
      else if ((event.event === 'signInEnded') === event.id.startsWith(`${prefix}signin-`)) {
        const finish = pending.get(event.id);
        if (finish) finish(event);
        else logNativeCode('scan.native_shell_late_result');
      }
      return true;
    },
  };
}
