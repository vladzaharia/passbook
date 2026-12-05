import { useEffect, useState } from 'react';

/** Renders a page's HTML on demand; null until it arrives. */
export function useHtml(load: () => Promise<string>): string | null {
  const [html, setHtml] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setHtml(null);
    void load().then((h) => {
      if (live) setHtml(h);
    });
    return () => {
      live = false;
    };
  }, [load]);
  return html;
}

/** The page's entrance motion would move the code after the markers measured it. */
const STILL =
  '<style>*,::before,::after{animation:none!important;transition:none!important}</style>';

/** The worker's real HTML in a frame with no scripts: it draws at the phone's natural size and scales with it. */
export function HtmlFrame({ html, title }: { html: string | null; title: string }) {
  return (
    <iframe
      className="pf-frame"
      title={title}
      sandbox="allow-same-origin"
      srcDoc={html === null ? '' : html.replace('</head>', `${STILL}</head>`)}
      tabIndex={-1}
    />
  );
}
