import { type ReactNode, useEffect, useRef } from 'react';
import { STATE_COPY } from '@/shared/copy/states.ts';
import { errorMessage, isApiError } from '../lib/errors.ts';
import { useChangeCount } from '../lib/motion.ts';
import { useInCard } from './in-card.ts';
import { StateView } from './state-view.tsx';

export interface ErrorStateProps {
  error?: unknown;
  /** One sentence: what happened and what to do. Defaults to the error's message. */
  title?: string;
  /** What failed to load ("messages"): "Could not load messages." leads, the error's message follows. */
  subject?: string;
  /** May return a promise (refetch); the button shows the RefreshCw verb meanwhile. */
  onRetry?: () => unknown;
  retryLabel?: string;
  action?: ReactNode;
  /**
   * A section of a page (a tab, a card): the small art, no buddy, so a view has one at most.
   * Defaults to true inside a Card (InCardContext), false elsewhere; pass it to override.
   */
  inline?: boolean;
  /** `stage`: the Workbench's dot-grid canvas, as its empty states have. */
  surface?: 'stage';
  /** Replaces the sentence's type (the Workbench sets one scale for its states). */
  titleClassName?: string;
  className?: string;
}

/** The generic failure reads "Passes did not load."; a message of the error's own (403, unavailable) stays. */
function failedLine(subject: string, message: string): string {
  if (message !== STATE_COPY.error) return message;
  return `${subject.charAt(0).toUpperCase()}${subject.slice(1)} did not load.`;
}

/** A dynamic import that failed: offline, or a deploy replaced the chunk. */
export function isChunkLoadError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return /dynamically imported module|Importing a module script failed|error loading dynamically|ChunkLoadError|Failed to fetch dynamically/i.test(
    message,
  );
}

/**
 * Adapter over StateView's failed state (slate card, unplugged art, Try again, a copyable `Ref` line). A failure after Try again shakes the art once; the first render never shakes.
 */
export function ErrorState({
  error,
  title,
  subject,
  onRetry,
  retryLabel,
  action,
  inline: inlineProp,
  titleClassName,
  surface,
  className,
}: ErrorStateProps) {
  const inCard = useInCard();
  const inline = inlineProp ?? inCard;
  const reference = isApiError(error) ? error.requestId : undefined;
  const failedAgain = useChangeCount(error);
  const art = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const svg = art.current?.querySelector('svg');
    if (!failedAgain || !svg) return;
    svg.removeAttribute('data-shake');
    void svg.getBoundingClientRect();
    svg.setAttribute('data-shake', '');
  }, [failedAgain]);

  return (
    <StateView
      size={inline ? 'inline' : 'panel'}
      state="failed"
      artRef={art}
      alert
      title={subject ? STATE_COPY.errorTitle : (title ?? errorMessage(error))}
      line={subject ? failedLine(subject, title ?? errorMessage(error)) : undefined}
      {...(onRetry ? { onRetry } : {})}
      {...(retryLabel ? { retryLabel } : {})}
      {...(reference ? { reference } : {})}
      secondary={action}
      canvas={surface === 'stage' && !inline}
      {...(titleClassName ? { titleClassName } : {})}
      className={className}
    />
  );
}
