import type { FormsData } from '../../pass-forms/index.ts';

/**
 * Where a template's forms come from: its preview data, never a real holder. The device API serves it;
 * until it does the app has no source and every Accepted passes surface stays hidden.
 */
export interface AcceptedSource {
  forms: (templateId: string, signal?: AbortSignal) => Promise<FormsData>;
}

export interface AcceptedTemplate {
  id: string;
  name: string;
}

let current: AcceptedSource | null = null;

/** The device API installs its source here once it serves preview data; tests and the gallery install fixtures. */
export function setAcceptedSource(source: AcceptedSource | null): void {
  current = source;
}

export const getAcceptedSource = (): AcceptedSource | null => current;
