import { createRoot } from 'react-dom/client';
import { ThemeProvider } from '../../lib/theme.tsx';
import { ErrorCard } from '../../ui/error-card/error-card.tsx';
import type { Island } from './islands.ts';

/** The not-found page's static card is the fallback; with script it becomes the standard error card. */
export const errorCardIsland: Island = {
  mount(el) {
    const slug = el.dataset.slug ?? 'not-found';
    createRoot(el).render(
      <ThemeProvider>
        <ErrorCard slug={slug} audience="developer" size="embedded" />
      </ThemeProvider>,
    );
  },
};
