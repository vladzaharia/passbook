import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { PATHS } from '../../../shared/developers.ts';
import { wbHref } from '../../../shared/workbench.ts';
import { ThemeProvider } from '../../lib/theme.tsx';
import { ErrorCard } from '../../ui/error-card/error-card.tsx';
import type { Island } from './islands.ts';

const HREFS = { home: PATHS.home, 'request-log': wbHref('logs') };

/** Search has no link: ask the shell's own key handler to open it. */
export const openSearch = (id: string): boolean => {
  if (id !== 'search') return false;
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
  return true;
};

/** The not-found page's static card is the fallback; with script it becomes the standard error card. */
export const errorCardIsland: Island = {
  mount(el) {
    const slug = el.dataset.slug ?? 'not-found';
    const title = document.title;
    // Hold the static card's height so the swap does not shift the page.
    el.style.minHeight = `${el.offsetHeight}px`;
    flushSync(() =>
      createRoot(el).render(
        <ThemeProvider>
          <ErrorCard
            slug={slug}
            audience="console"
            size="embedded"
            hrefs={HREFS}
            onAction={openSearch}
          />
        </ThemeProvider>,
      ),
    );
    // The card titles the page "<title> · PassBook"; the portal's own head title stays.
    document.title = title;
  },
};
