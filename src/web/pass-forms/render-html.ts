/** The worker's real renderers' output, committed under ./rendered. `render-html.worker.test.ts` rewrites it with `-u`, so a renderer change fails there until it is refreshed. */
export async function emailHtml(): Promise<string> {
  return (await import('./rendered/email.txt?raw')).default;
}

export async function pageHtml(theme: 'light' | 'dark' | undefined): Promise<string> {
  if (theme === 'light') return (await import('./rendered/page-light.txt?raw')).default;
  if (theme === 'dark') return (await import('./rendered/page-dark.txt?raw')).default;
  return (await import('./rendered/page.txt?raw')).default;
}
