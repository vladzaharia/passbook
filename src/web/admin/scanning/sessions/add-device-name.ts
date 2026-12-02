import type { AddStepId, addErrors } from './add-device-draft.ts';

/** `base`, else `base 2`, `base 3`... cut to the 40 characters a device name takes. */
export function freeName(base: string, taken: readonly string[]): string {
  const used = new Set(taken.map((n) => n.toLowerCase()));
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? '' : ` ${n}`;
    const name = `${base.slice(0, 40 - suffix.length).trimEnd()}${suffix}`;
    if (!used.has(name.toLowerCase())) return name;
  }
}

/** Holds Next on the step whose gate shows; `wait` never turns another step invalid. */
export function gateErrors(base: ReturnType<typeof addErrors>, at: AddStepId | undefined) {
  if (!at) return base;
  return {
    ...base,
    [at]: { ...(base as Record<string, object | undefined>)[at], wait: 'Not in your plan.' },
  };
}
