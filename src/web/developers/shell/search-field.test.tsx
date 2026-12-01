// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TopBar } from '../pages/layout.tsx';
import { initSearchField } from './search-field.ts';

const handOff = vi.fn();
const field = () => document.querySelector<HTMLElement>('[data-search-field]') as HTMLElement;
const input = () =>
  document.querySelector<HTMLInputElement>('[data-search-input]') as HTMLInputElement;
const button = () => document.querySelector<HTMLElement>('[data-search-open]') as HTMLElement;
const key = (k: string) =>
  input().dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));

beforeEach(() => {
  document.body.innerHTML = renderToStaticMarkup(<TopBar />);
  handOff.mockReset();
});
afterEach(() => {
  document.body.innerHTML = '';
});

describe('the bar search field', () => {
  it('is collapsed by default, behind a button named Search', () => {
    initSearchField(document.body, handOff);
    expect(field().dataset.open).toBe('false');
    expect(button().getAttribute('aria-label')).toBe('Search');
    expect(document.querySelector('.wl-msf-box')?.hasAttribute('inert')).toBe(true);
  });

  it('puts search, Workbench, then the account on the right', () => {
    const right = document.querySelector('[data-menubar] .ml-auto') as HTMLElement;
    const order = [...right.children].map((c) =>
      c.matches('[data-search-field]')
        ? 'search'
        : c.querySelector('[data-wb-link]')
          ? 'workbench'
          : c.getAttribute('data-island') === 'account'
            ? 'account'
            : c.getAttribute('data-wb-link') !== null
              ? 'workbench'
              : (c.getAttribute('data-island') ?? c.tagName),
    );
    expect(order.filter((o) => ['search', 'workbench', 'account'].includes(o))).toEqual([
      'search',
      'workbench',
      'account',
    ]);
  });

  it('expands on click and takes focus', () => {
    initSearchField(document.body, handOff);
    button().click();
    expect(field().dataset.open).toBe('true');
    expect(document.activeElement).toBe(input());
  });

  it('expands from the handle the shortcut uses', () => {
    const f = initSearchField(document.body, handOff);
    f?.expand();
    expect(f?.expanded()).toBe(true);
    expect(document.activeElement).toBe(input());
  });

  it('collapses on Escape and clears the text', () => {
    initSearchField(document.body, handOff);
    button().click();
    input().value = 'x';
    key('Escape');
    expect(field().dataset.open).toBe('false');
    expect(input().value).toBe('');
    expect(document.activeElement).toBe(button());
  });

  it('collapses on blur when empty, stays while it has text', () => {
    initSearchField(document.body, handOff);
    button().click();
    input().dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }));
    expect(field().dataset.open).toBe('false');
    button().click();
    input().value = 'k';
    input().dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }));
    expect(field().dataset.open).toBe('true');
  });

  it('hands the text to the palette, and take() collapses after a result is chosen', () => {
    const f = initSearchField(document.body, handOff);
    button().click();
    input().value = 'webhooks';
    input().dispatchEvent(new Event('input', { bubbles: true }));
    expect(handOff).toHaveBeenCalledWith('webhooks');
    expect(f?.take()).toBe('webhooks');
    expect(field().dataset.open).toBe('false');
  });
});
