import { BRAND as GREENLIGHT } from '@/generated/brand-marks/greenlight.ts';
import type { ErrorSlug } from '@/shared/errors/slugs.ts';
import { BrandMark } from '../../ui/brand-mark.tsx';
import { ErrorCardBody, useErrorCardModel } from '../../ui/error-card/error-card-body.tsx';
import { BrandMark as PassBookMark } from '../../ui/layout/brand-mark.tsx';

export interface ScanErrorCardProps {
  slug: ErrorSlug;
  testId?: string;
  requestId?: string | undefined;
  /** A failure made on this device, with no request id. */
  clientRef?: string | undefined;
  onRetry?: (() => unknown) | undefined;
  /** Runs an action the card cannot (scan again, enter a code); true when handled. */
  onAction?: ((id: string) => boolean | undefined) | undefined;
  /** The scanner's name, shown on the stub. */
  device?: string | undefined;
}

/**
 * The staff error card for /scan and the Operator: the kit card's rows, structure and stub, with a
 * static mark where the page card has its scene. CSS only. It never imports the error stage.
 */
export function ScanErrorCard({
  slug,
  testId,
  requestId,
  clientRef,
  onRetry,
  onAction,
  device,
}: ScanErrorCardProps) {
  const model = useErrorCardModel({
    slug,
    audience: 'staff',
    size: 'embedded',
    requestId,
    clientRef,
    device,
  });
  const greenlight = /Greenlight/.test(model.sentence);
  return (
    <ErrorCardBody
      model={model}
      landmark={false}
      testId={testId}
      onRetry={onRetry}
      onAction={onAction}
      top={
        <span className="ec-lockup" aria-hidden="true">
          {greenlight ? (
            <BrandMark brand={GREENLIGHT} size={24} />
          ) : (
            <PassBookMark className="text-accent-fg" />
          )}
        </span>
      }
    />
  );
}
