import { SURFACE_WORDS } from '@/shared/copy/surfaces.ts';
import { StaticSurfaceLockup } from '../../ui/layout/surface-lockup-static.tsx';
import '../../ui/layout/wordmark.css';
import './scan-lockup.css';

/**
 * PassBook with SCANNER under it, in one muted ink. The static twin only: /scan never loads the
 * lockup's motion chunk.
 */
export function ScanLockup() {
  return (
    <span className="scan-lockup" role="img" aria-label={`PassBook ${SURFACE_WORDS.scanner}`}>
      <StaticSurfaceLockup surface={SURFACE_WORDS.scanner} mono stack />
    </span>
  );
}
