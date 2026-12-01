// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const seeded = vi.fn();
vi.mock('../search/palette-island.tsx', () => ({
  // The palette's input takes focus a little after it opens, as the dialog does.
  toggleSearch: () => {
    setTimeout(() => {
      const el = document.createElement('input');
      el.setAttribute('role', 'combobox');
      document.body.append(el);
      el.focus();
    }, 40);
  },
  seedSearch: seeded,
}));

import { TopBar } from '../pages/layout.tsx';
import { initSearch } from './search.ts';

beforeEach(() => {
  document.body.innerHTML = renderToStaticMarkup(<TopBar />);
  seeded.mockClear();
});
afterEach(() => {
  document.body.innerHTML = '';
});

describe('typing straight after opening the bar search', () => {
  const typeFast = (text: string) => {
    const input = document.querySelector<HTMLInputElement>(
      '[data-search-input]',
    ) as HTMLInputElement;
    for (const ch of text) {
      input.value += ch;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
  };

  it('keeps every key, in order, after the shortcut', async () => {
    initSearch();
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }),
    );
    typeFast('webhooks');
    await vi.waitFor(() => expect(seeded).toHaveBeenCalledWith('webhooks'));
    expect(seeded).toHaveBeenCalledTimes(1);
  });

  it('keeps every key, in order, after a click', async () => {
    initSearch();
    document.querySelector<HTMLElement>('[data-search-open]')?.click();
    typeFast('idempotency');
    await vi.waitFor(() => expect(seeded).toHaveBeenCalledWith('idempotency'));
  });
});
