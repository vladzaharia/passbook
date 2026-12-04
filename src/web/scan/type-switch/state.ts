/** The type this page runs as, from its first session. Memory only: a reload starts with none. */
export const watch: {
  type?: string;
  /** A switch in progress keeps the old type: later requests fail `DEVICE_TYPE_CHANGED` instead of acting. */
  frozen?: boolean;
  check?: (res?: Response) => void;
  /** The kiosk controller sets this: a result on screen finishes its hold, an input flow is cut short. */
  busy?: () => 'result' | 'input' | 'idle';
} = {};

export const typeHeaders = (): Record<string, string> =>
  watch.type ? { 'x-scan-type': watch.type } : {};
export const requestTypeCheck = (res?: Response): void => watch.check?.(res);
