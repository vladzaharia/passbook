import { SURFACE_WORDS } from '@/shared/copy/surfaces.ts';
import { StaticSurfaceLockup } from '../../ui/layout/surface-lockup-static.tsx';
import '../../ui/layout/wordmark.css';
import './scan-lockup.css';

export type ScanLockupLayout = 'row' | 'stack' | 'auto';

/**
 * PassBook SCANNER in full colour with the kit's ink name (Rubik 600, as the Console header).
 * `row` is the header form (mark, name, bar, word on one line, as the Console sign-in); `stack` is for
 * centred brand moments and tight spots; `auto` renders both and a container query on `.scan-stage`
 * picks one (row from 21rem). `mono` is for the staff sheet's one-ink head only. The static twin
 * only: /scan never loads the lockup's motion chunk.
 */
export function ScanLockup({
  mono = false,
  layout = 'stack',
}: {
  mono?: boolean;
  layout?: ScanLockupLayout;
}) {
  const form = (stack: boolean, part?: 'row' | 'stack') => (
    <span
      className="scan-lockup-form"
      data-form={part}
      aria-hidden={layout === 'auto' || undefined}
    >
      <StaticSurfaceLockup
        surface={SURFACE_WORDS.scanner}
        mono={mono}
        stack={stack}
        nameClassName="font-semibold text-fg-strong"
      />
    </span>
  );
  return (
    <span
      className="scan-lockup"
      data-mono={mono || undefined}
      data-layout={layout}
      role="img"
      aria-label={`PassBook ${SURFACE_WORDS.scanner}`}
    >
      {layout === 'auto' ? (
        <>
          {form(false, 'row')}
          {form(true, 'stack')}
        </>
      ) : (
        form(layout === 'stack')
      )}
    </span>
  );
}
