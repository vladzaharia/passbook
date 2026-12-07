/**
 * The worker's real renderers' output, committed under public/forms-preview and framed by URL: a
 * srcdoc frame inherits the embedder's policy (style-src 'self'), which blocks these pages' inline
 * styles. `render-html.worker.test.ts` rewrites the files with `-u`, so a renderer change fails there until they are refreshed.
 */
export const EMAIL_FRAME = '/forms-preview/email.html';

export function pageFrame(theme: 'light' | 'dark' | undefined): string {
  if (theme === 'light') return '/forms-preview/page-light.html';
  if (theme === 'dark') return '/forms-preview/page-dark.html';
  return '/forms-preview/page.html';
}
