import { afterEach, describe, expect, it, vi } from 'vitest';
import { errorCardIsland, openSearch } from './error-card-island.tsx';

afterEach(() => {
  document.body.innerHTML = '';
});

describe('the not-found island', () => {
  it('renders the standard card with live actions and keeps the page title', async () => {
    document.title = 'Page not found · Developers · PassBook';
    const el = document.createElement('div');
    el.dataset.slug = 'not-found';
    document.body.append(el);
    await errorCardIsland.mount(el);
    const actions = [...el.querySelectorAll<HTMLElement>('[data-action]')];
    expect(actions.map((a) => a.dataset.action)).toEqual(['home', 'search']);
    for (const a of actions) {
      expect(a.tagName === 'A' ? a.getAttribute('href') : 'button').toBeTruthy();
    }
    expect(el.textContent).toContain('Check the address, or search.');
    expect(document.title).toBe('Page not found · Developers · PassBook');
  });

  it('opens search through the shell key', () => {
    const keys = vi.fn();
    document.addEventListener('keydown', keys);
    expect(openSearch('search')).toBe(true);
    expect(openSearch('home')).toBe(false);
    expect(keys).toHaveBeenCalledTimes(1);
    document.removeEventListener('keydown', keys);
  });
});
