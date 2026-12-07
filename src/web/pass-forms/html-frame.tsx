/** The worker's real HTML in a frame with no scripts: it draws at the phone's natural size and scales with it. */
export function HtmlFrame({ src, title }: { src: string; title: string }) {
  return (
    <iframe
      className="pf-frame"
      title={title}
      sandbox="allow-same-origin"
      src={src}
      tabIndex={-1}
    />
  );
}
