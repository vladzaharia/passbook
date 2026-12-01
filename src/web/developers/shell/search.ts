import { initSearchField, type SearchField } from './search-field.ts';

const typing = (el: EventTarget | null) =>
  el instanceof HTMLElement &&
  (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

/**
 * ⌘K or Ctrl+K opens search from any page, and so does "/" outside a field and any
 * `[data-search]` button. The palette, its kit pieces and the index are one lazy chunk; this stays
 * a few lines in the initial load.
 */
export function initSearch(): void {
  let loading: Promise<typeof import('../search/palette-island.tsx')> | null = null;
  const load = () => {
    loading ??= import('../search/palette-island.tsx');
    return loading;
  };
  const open = () => void load().then((m) => m.toggleSearch());
  // The bar's field: the first key hands its text to the palette, then it collapses.
  let field: SearchField | null = null;
  const handOff = (text: string) =>
    void load().then((m) => {
      if (field && !field.expanded()) return; // an earlier key already opened it
      const typed = field?.take() ?? text;
      m.toggleSearch(typed.trim() ? typed : undefined);
    });
  field = initSearchField(document.body, handOff);
  // ⌘K and "/" expand the field when there is one; a page without it opens the palette.
  const start = () => {
    if (!field || document.querySelector('[role="dialog"]')) return open();
    if (field.expanded()) field.collapse();
    else {
      void load();
      field.expand();
    }
  };
  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      start();
    } else if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey && !typing(e.target)) {
      e.preventDefault();
      start();
    }
  });
  for (const el of document.querySelectorAll<HTMLElement>(
    '[data-search]:not([data-search-open])',
  )) {
    el.addEventListener('click', open);
    // The chunk is small; start it when the pointer or focus gets near.
    el.addEventListener('pointerenter', () => void load(), { once: true });
    el.addEventListener('focus', () => void load(), { once: true });
  }
  document
    .querySelector('[data-search-open]')
    ?.addEventListener('pointerenter', () => void load(), {
      once: true,
    });
}
