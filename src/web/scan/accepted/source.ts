import type { AcceptedPass } from './model.ts';

/**
 * Where the passes come from: the SK22 device feed (`GET /scan/accepted-passes`), mapped to one
 * `AcceptedPass` per template (its preview pass-view and the print designs it has). Never a real
 * holder. Until the feed lands the app has no source and every Accepted passes surface stays hidden.
 */
export interface AcceptedSource {
  load: (signal?: AbortSignal) => Promise<AcceptedPass[]>;
}

let current: AcceptedSource | null = null;

/** The device API installs its source here; tests and the gallery install fixtures. */
export function setAcceptedSource(source: AcceptedSource | null): void {
  current = source;
}

export const getAcceptedSource = (): AcceptedSource | null => current;
