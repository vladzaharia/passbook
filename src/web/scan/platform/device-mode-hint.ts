/**
 * The page's "re-read my device type now" hint for the native shell. The page may ask before the
 * shell connects (right after pairing the runtime does not exist yet): the ask waits for the shell's
 * features and goes out once, if it advertised `deviceMode`.
 */
let pending = false;
let active: (() => boolean) | null = null;

export function requestDeviceModeHint(): void {
  if (!active?.()) pending = true;
}

/** The runtime binds its shell's sender; returns the unbind. */
export function bindDeviceModeHint(send: () => boolean): () => void {
  active = send;
  return () => {
    if (active === send) active = null;
  };
}

/** After the shell's features are known. */
export function flushDeviceModeHint(): void {
  if (pending && active?.()) pending = false;
}
