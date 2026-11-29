/**
 * The bridge `helpAlert` op (SDA §11, an A26 feature in the `hello` handshake): a native shell
 * rings the responder with an app push and a time-sensitive sound. A stub until the shells list
 * the feature: no sender is set, so the call does nothing and the web chime and haptic carry on.
 */
export interface HelpAlert {
  id: string;
  level: 'normal' | 'escalated';
  expiresAt: number;
}

let sender: ((alert: HelpAlert) => void) | null = null;

/** Set by the native reader once the app has listed `helpAlert`; null clears it. */
export function setHelpAlertSender(send: ((alert: HelpAlert) => void) | null) {
  sender = send;
}

/** Returns whether the shell took the alert. */
export function helpAlert(alert: HelpAlert): boolean {
  if (!sender) return false;
  sender(alert);
  return true;
}
