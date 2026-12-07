import type { ReactNode } from 'react';
import { useDocumentTitle } from '../../lib/route-focus.tsx';
import { ErrorStage } from '../error-stage/error-stage.tsx';
import { BrandMark } from '../layout/brand-mark.tsx';
import { SurfaceLockup } from '../layout/surface-lockup.tsx';
import { ErrorCardBody, type ErrorCardBodyProps, useErrorCardModel } from './error-card-body.tsx';
import type { ErrorCardInput } from './model.ts';

export interface ErrorCardProps
  extends ErrorCardInput,
    Omit<ErrorCardBodyProps, 'model' | 'top' | 'testId' | 'retrySeconds' | 'retryUntil'> {
  /** Mounts the stage behind the card: the slug's still, then its scene. */
  stage?: boolean | undefined;
}

/**
 * The error card ("Stub"): one card for every error page. What happened and what to do on the face;
 * the support code, request id and time on the stub, with Copy details. Client-side failures never
 * say "Reported": only a server-logged one sets `reported`.
 */
export function ErrorCard(props: ErrorCardProps) {
  const { onAction, hrefs, onRetry, landmark, stage, random, ...input } = props;
  const m = useErrorCardModel(input);
  const embedded = m.size === 'embedded';
  useDocumentTitle(m.title);
  const surfaceName = m.surface && m.audience !== 'holder' ? `PassBook ${m.surface}` : undefined;
  // Staff and embedded cards carry no lockup row; a holder page shows the org's name.
  const lockup: ReactNode =
    m.audience === 'staff' || embedded ? null : (
      <div
        className="ec-lockup"
        {...(surfaceName ? { role: 'img', 'aria-label': surfaceName } : {})}
      >
        {m.audience === 'holder' && m.org.name ? (
          <b>{m.org.name}</b>
        ) : m.surface && m.audience !== 'holder' ? (
          <SurfaceLockup surface={m.surface} hello={false} />
        ) : (
          <span className="wl-lk">
            <BrandMark className="text-accent-fg" />
            <span className="wl-lk-name">PassBook</span>
          </span>
        )}
      </div>
    );
  return (
    <>
      {stage ? <ErrorStage slug={m.row.slug} /> : null}
      <ErrorCardBody
        model={m}
        retrySeconds={input.retrySeconds}
        retryUntil={input.retryUntil}
        onAction={onAction}
        hrefs={hrefs}
        onRetry={onRetry}
        landmark={landmark}
        random={random}
        top={lockup}
      />
    </>
  );
}
