import type { AppError } from '../../../platform/errors-core.ts';
import type { ToolResult } from './types.ts';

export const toolError = (message: string): ToolResult => ({ content: message, isError: true });

/** Org content is untrusted data: it travels in a `data` envelope with its source, never as prose. */
export const toolData = (source: string, data: unknown): ToolResult => ({
  content: JSON.stringify({ source, data }),
  isError: false,
});

/** A typed message for the model: the code, the sentence and the field issues. */
export function describeError(error: AppError): string {
  const list = (error.issues ?? [])
    .slice(0, 12)
    .map((i) => `${i.path ? `${i.path}: ` : ''}${i.message}`)
    .join(' | ');
  return `${error.code}: ${error.message}${list ? ` ${list}` : ''}`;
}
