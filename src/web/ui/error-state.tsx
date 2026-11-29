import { FailedView } from './failed-view.tsx';

/** A dynamic import that failed: offline, or a deploy replaced the chunk. */
export function isChunkLoadError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return /dynamically imported module|Importing a module script failed|error loading dynamically|ChunkLoadError|Failed to fetch dynamically/i.test(
    message,
  );
}

/** Adapter over FailedView (the one renderer), until importers move. */
export const ErrorState = FailedView;
