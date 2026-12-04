/** The type this page runs as, from its first session. Memory only: a reload starts with none. */
export const watch: {
  type?: string;
  /** A switch in progress keeps the old type: later requests fail `DEVICE_TYPE_CHANGED` instead of acting. */
  frozen?: boolean;
  check?: (res?: Response) => void;
} = {};

export const believedType = (): string | undefined => watch.type;
export const typeHeaders = (): Record<string, string> =>
  watch.type ? { 'x-scan-type': watch.type } : {};
export function believe(type: string | undefined): void {
  if (!watch.frozen) watch.type = type;
}
export const requestTypeCheck = (res?: Response): void => watch.check?.(res);
export function bindTypeCheck(fn: (res?: Response) => void): () => void {
  watch.check = fn;
  return () => {
    if (watch.check === fn) watch.check = undefined;
  };
}
