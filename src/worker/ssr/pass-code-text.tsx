import { renderToStaticMarkup } from 'react-dom/server';
import { PassCodeText } from '../../web/ui/pass-code-text.tsx';

/**
 * The pass code as markup, from the same component as the SPA; the page adds `web/ui/pass-code-text.css?raw`
 * to its style block. Classes only: no org colour here, so no inline style (pages are CSP-strict) and the
 * digits take the brand default.
 */
export const passCodeTextHtml = (code: string): string =>
  renderToStaticMarkup(<PassCodeText code={code} />);
