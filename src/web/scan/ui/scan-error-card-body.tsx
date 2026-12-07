import { BRAND as GREENLIGHT } from '@/generated/brand-marks/greenlight.ts';
import { BrandMark } from '../../ui/brand-mark.tsx';
import { ErrorCardBody, useErrorCardModel } from '../../ui/error-card/error-card-body.tsx';
import { BrandMark as PassBookMark } from '../../ui/layout/brand-mark.tsx';
import type { ScanErrorCardProps } from './scan-error-card.tsx';

/**
 * The staff error card for /scan and the Operator: the kit card's rows, structure and stub, with a
 * static mark where the page card has its scene. CSS only. It never imports the error stage.
 */
export function ScanErrorCardImpl({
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
