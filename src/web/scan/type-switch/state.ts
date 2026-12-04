/** The type this page runs as, from its first session. Memory only: a reload starts with none. */
export const watch: {
  type?: string;
  /** `x-scan-type` for requests outside the typed client; set with `type`. */
  headers?: Record<string, string>;
  /** A switch in progress keeps the old type: later requests fail `DEVICE_TYPE_CHANGED` instead of acting. */
  frozen?: boolean;
  check?: (res?: Response) => void;
  /** The kiosk controller sets this: a result on screen finishes its hold, an input flow is cut short. */
  busy?: () => 'result' | 'input' | 'idle';
} = {};

export const requestTypeCheck = (res?: Response): void => watch.check?.(res);
