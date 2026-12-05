import { renderToStaticMarkup } from 'react-dom/server';
import {
  LiveCodeLockup,
  LiveCodeMark,
  type LiveCodeMarkProps,
  LiveCodePill,
} from '../../web/ui/live-code-mark.tsx';

// The SPA's components rendered as static markup, from the same outlined path data (no <text>, no font).

/** The mark as markup, exactly as the SPA renders it. */
export const liveCodeMarkHtml = (props: LiveCodeMarkProps = {}): string =>
  renderToStaticMarkup(<LiveCodeMark {...props} />);

/** The lockup as markup. */
export const liveCodeLockupHtml = (props: LiveCodeMarkProps = {}): string =>
  renderToStaticMarkup(<LiveCodeLockup {...props} />);

/** The pill as markup. */
export const liveCodePillHtml = (props: LiveCodeMarkProps = {}): string =>
  renderToStaticMarkup(<LiveCodePill {...props} />);
