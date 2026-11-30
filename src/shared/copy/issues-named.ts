export type Params = Record<string, string | undefined>;
/** A sentence, or one built from the issue's own params. `named` falls back to its general sentence when a report has none. */
export type Words = string | ((p: Params) => string);

export const named =
  (
    general: string,
    keys: readonly string[],
    specific: (p: Record<string, string>) => string,
  ): Words =>
  (p) =>
    keys.every((k) => p[k]) ? specific(p as Record<string, string>) : general;
