import { SURFACE_WORDS } from '@/shared/copy/surfaces.ts';
import { StaticSurfaceLockup } from '../../ui/layout/surface-lockup-static.tsx';
import '../../ui/layout/wordmark.css';
import './scan-lockup.css';

/**
 * PassBook with SCANNER under it, in full colour with the kit's ink name (Rubik 600, as the Console header).
 * `mono` is for the staff sheet's one-ink head only. The static twin only: /scan never loads the
 * lockup's motion chunk.
 */
export function ScanLockup({ mono = false }: { mono?: boolean }) {
  return (
    <span
      className="scan-lockup"
      data-mono={mono || undefined}
      role="img"
      aria-label={`PassBook ${SURFACE_WORDS.scanner}`}
    >
      <StaticSurfaceLockup
        surface={SURFACE_WORDS.scanner}
        mono={mono}
        stack
        nameClassName={mono ? undefined : 'font-semibold text-fg-strong'}
      />
    </span>
  );
}
