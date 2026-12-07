import type { ReactNode } from 'react';
import { PHONE, useMediaQuery } from '../../../lib/media.ts';
import { Button, Callout } from '../../../ui/index.ts';
import { useDesignerHost } from './host.tsx';

/**
 * Desktop (1280 and up): structure and inspector, the card, the issues. Tablet: the inspector
 * beside the card, issues under it. Phone: the card alone, read only.
 */
export function DesignerLayout({
  templateId,
  structure,
  preview,
  issues,
  below,
  readOnly = false,
  previewOnPhone = true,
  wideStage = false,
  empty = false,
}: {
  templateId: string;
  structure: ReactNode;
  preview: ReactNode;
  issues: ReactNode;
  /** Under the stage: what the host adds (the Workbench's code). */
  below?: ReactNode;
  readOnly?: boolean;
  /** A preview that cannot be read at phone width leaves only the notice and the way back. */
  previewOnPhone?: boolean;
  /** The card takes the width left beside the inspector, sticky while it scrolls (print blocks). */
  wideStage?: boolean;
  /** Nothing to preview yet: the phone notice is left out. */
  empty?: boolean;
}) {
  const phone = useMediaQuery(PHONE);
  const { Link, extras } = useDesignerHost();
  if (phone && extras) return <extras.Phone preview={preview} issues={issues} />;
  if (phone) {
    return (
      <div className="grid gap-4">
        {empty ? null : (
          <Callout tone="info" title={previewOnPhone ? 'Preview only' : 'Use a larger screen'} />
        )}
        {Link ? (
          <Button asChild variant="outline" className="justify-self-center">
            <Link place={{ to: 'template', templateId }}>Back to template</Link>
          </Button>
        ) : null}
        {previewOnPhone ? preview : null}
      </div>
    );
  }
  return (
    <div className="dz-layout" data-testid="designer-layout" data-wide={wideStage || undefined}>
      <div className="dz-structure min-w-0" inert={readOnly} data-readonly={readOnly || undefined}>
        {structure}
      </div>
      <div className="dz-stage min-w-0">
        {preview}
        {below}
      </div>
      <div className="dz-issues min-w-0">{issues}</div>
    </div>
  );
}
