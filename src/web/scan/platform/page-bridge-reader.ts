import type { NativeShellHooks } from './native-shell.ts';

/** One reader on the page bridge: the scanner loop, staff entry, a key bridge. */
export interface PageBridgeReader {
  /** Extra hello features this reader needs. Pure: the bridge sends a hello only when the union changes. */
  features?(): readonly string[];
  /** At each hello sent: drop session state the app forgets on hello. */
  hello?(): void;
  /** `ready` or `capabilities`, after the bridge took the version, the features and the shell. */
  state(message: Record<string, unknown>, newSession: boolean): void;
  /** Any other app event, newest reader first; true when taken. Only the owner takes scans. */
  event(message: Record<string, unknown>, owner: boolean): boolean;
  /** A newer reader took the tag session: end this one's open session. */
  yieldTag(): void;
  /** This reader is the owner again: resend its start or stop. */
  resume(): void;
  /** Detached: end its own sessions; `owner` when the app's reading was its to stop. */
  end(owner: boolean): void;
  /**
   * Only these hooks reach the page shell; the bridge owns `insets` and `idPrefix`. `crashReports` goes to
   * the owner alone, so one crash is reported once.
   */
  shell?: Pick<NativeShellHooks, 'crashReports' | 'deviceMode' | 'featuresChanged'>;
}
