import {
  type CrashReport,
  NativeShellEventSchema,
  type NativeShellFeature,
  NativeShellOpSchema,
} from '../../../shared/contracts/native-shell.ts';
import { applyNativeInsets, type NativeInsets } from './native-insets.ts';
import { logNativeCode } from './native-shell-log.ts';

/** Features this page implements; the hello lists them and the shell lists the ones it has. */
export const PAGE_SHELL_FEATURES: readonly NativeShellFeature[] = [
  'nativeSignIn',
  'shell',
  'insets',
  'crashReports',
  'lockTask',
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
};
const OP_TIMEOUT_MS = 15_000;
const UNSUPPORTED: ShellResult = { ok: false, code: 'UNSUPPORTED' };

export interface NativeShellHooks {
  crashReports?(reports: CrashReport[]): void;
  insets?(insets: NativeInsets): void;
  setTimeout?: (fn: () => void, ms: number) => unknown;
}

/** The staff app's shell ops. An op the app did not advertise sends nothing and answers `UNSUPPORTED`. */
export function createNativeShell(send: (message: object) => void, hooks: NativeShellHooks = {}) {
  let features = new Set<string>();
  let seq = 0;
  const pending = new Map<string, (event: Record<string, unknown> | null) => void>();
  const timer = hooks.setTimeout ?? ((fn, ms) => setTimeout(fn, ms));

  const request = <T>(
    message: Record<string, unknown>,
    done: (event: Record<string, unknown> | null) => T,
    timeoutMs: number | null = OP_TIMEOUT_MS,
  ): Promise<T> =>
    new Promise((resolve) => {
      const id = `shell-${++seq}`;
      const finish = (event: Record<string, unknown> | null) => {
        if (!pending.delete(id)) return;
        resolve(done(event));
      };
      pending.set(id, finish);
      if (timeoutMs !== null) timer(() => finish(null), timeoutMs);
      send({ ...message, id });
    });
  const gated = (feature: NativeShellFeature, message: Record<string, unknown>) => {
    if (!features.has(feature)) return null;
    // A path the contract refuses never leaves the page.
    return NativeShellOpSchema.safeParse({ id: 'x', ...message }).success ? message : false;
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
    },
    has: (feature: NativeShellFeature) => features.has(feature),
    /** Ends every op still waiting, as the app that took them is gone (new `ready`). */
    clear() {
      for (const finish of [...pending.values()]) finish(null);
    },
    signIn(next: string, options: { stepUp?: true; prompt?: 'login' } = {}): Promise<SignInResult> {
      const message = { op: 'signIn', next, ...options };
      const checked = gated('nativeSignIn', message);
      if (checked === null) return Promise.resolve({ ok: false, outcome: 'unsupported' });
      if (checked === false) return Promise.resolve({ ok: false, outcome: 'failed' });
      return request(
        checked,
        (event) =>
          event === null
            ? { ok: false, outcome: 'failed' }
            : ({
                ok: false,
                outcome: event.outcome,
                ...(event.code ? { code: event.code } : {}),
              } as SignInResult),
        null, // the person may take minutes in the system sheet
      );
    },
    openSettings: (target: 'app' | 'shell' | 'camera' | 'bluetooth' | 'nfc') =>
      run('shell', { op: 'openSettings', target }),
    openWindow: (kind: 'admin' | 'customer', path: string) =>
      run('shell', { op: 'openWindow', kind, path }),
    lockTask: (on: boolean) => run('lockTask', { op: 'lockTask', on }),
    crashReportsAck(ids: string[]) {
      if (!features.has('crashReports') || ids.length === 0) return;
      send({ op: 'crashReportsAck', ids: ids.slice(0, 20) });
    },
    /** True when the message was a shell event, handled or refused. Malformed ones log a code only. */
    handle(message: Record<string, unknown>): boolean {
      const feature = typeof message.event === 'string' ? EVENT_FEATURE[message.event] : undefined;
      if (!feature) return false;
      if (!features.has(feature)) {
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
      else if (pending.has(event.id)) pending.get(event.id)?.(event);
      return true;
    },
  };
}
