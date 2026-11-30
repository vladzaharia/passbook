import { type ComponentProps, createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ENDED_STATE } from '../../shared/state-presets.ts';
import { HOURGLASS } from '../../web/ui/art/wallet-states.tsx';
import { StateView } from '../../web/ui/state-view.tsx';
import { renderErrorPage } from './error-page.tsx';
import { renderJoinPage } from './join-page.tsx';
import { renderNotFoundPage } from './pass-page.tsx';
import { type PageState, renderStatePage, stateProps, stateViewHtml } from './state-view.tsx';

const NONCE = 'n0nce';
const STATES: PageState[] = ['not-found', 'ended', 'no-access', 'failed', 'throttled'];
const ACTION = '<a class="btn outline" href="/">Go to My passes</a>';
const view = (html: string) => /<main class="sv-main">([\s\S]*)<\/main>/.exec(html)?.[1] ?? '';
const h1 = (html: string) => /<h1[^>]*>([^<]*)<\/h1>/.exec(html)?.[1];
const scene = (html: string) => /data-buddy=""[^>]*data-scene="([a-z]+)"/.exec(html)?.[1];

describe('SSR state view', () => {
  // The SPA's own props for each state, written out here and not read from stateProps.
  const SPA: Record<PageState, ComponentProps<typeof StateView>> = {
    'not-found': { title: '', state: 'not-found', art: 'wallet', artState: 'lost' },
    ended: { title: '', ...ENDED_STATE },
    'no-access': { title: '', state: 'no-access', art: 'lock' },
    failed: { title: '', state: 'failed', alert: true },
    throttled: {
      title: '',
      state: 'failed',
      art: 'wallet',
      artState: 'login',
      aside: HOURGLASS,
      scene: 'beat',
      alert: true,
    },
  };
  const text = (html: string) =>
    html
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  const tags = (html: string) => (html.match(/<[a-z0-9]+|data-[a-z-]+="[^"]*"/g) ?? []).join(' ');

  it.each(STATES)('matches the SPA StateView in text and structure for %s', (state) => {
    const props = { title: 'Title', line: 'One line.' };
    const spa = renderToStaticMarkup(
      createElement(StateView, {
        size: 'hosted',
        heading: true,
        ...SPA[state],
        ...props,
        action: createElement('a', { className: 'btn outline', href: '/' }, 'Go to My passes'),
      }),
    );
    const ssr = stateViewHtml({ state, ...props, action: ACTION });
    expect(text(ssr)).toBe(text(spa));
    expect(tags(ssr)).toBe(tags(spa));
    expect(ssr).toBe(spa);
  });

  it('gives the rate limit the hourglass and the ended state its drooping pass', () => {
    expect(stateViewHtml({ state: 'throttled', title: 'x' })).toContain('data-part="hg"');
    expect(stateViewHtml({ state: 'failed', title: 'x' })).not.toContain('data-part="hg"');
    expect(stateProps('ended')).toBe(ENDED_STATE);
  });

  it('keeps an org name with the slot sentinel or $& out of the action slot', () => {
    const name = `${String.fromCharCode(0xe000)}action${String.fromCharCode(0xe001)} $& $1`;
    const html = stateViewHtml({ state: 'failed', title: name, line: name, action: ACTION });
    expect(html.split(ACTION)).toHaveLength(2);
    expect(html.match(/\$&/g)).toHaveLength(2);
    expect(html.indexOf(ACTION)).toBeGreaterThan(html.lastIndexOf('$&'));
  });

  it('escapes the title and line, and leaves the action as given', () => {
    const html = stateViewHtml({ state: 'failed', title: '<x>', line: 'a&b', action: ACTION });
    expect(html).toContain('&lt;x&gt;');
    expect(html).toContain('a&amp;b');
    expect(html).toContain(ACTION);
  });

  it('is a page of its own: one h1, the bar, the replay script, no inline script', () => {
    const html = renderStatePage({
      state: 'not-found',
      title: 'Gone',
      nonce: NONCE,
      action: ACTION,
    });
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).toContain('<header class="sv-bar">');
    expect(html).toContain('<script src="/buddy-replay.js" defer></script>');
    expect(html).not.toMatch(/<script(?![^>]*\ssrc="\/)/);
    expect(
      renderStatePage({ state: 'ended', title: 'x', nonce: NONCE, replay: false }),
    ).not.toContain('buddy-replay');
  });
});

describe('state pages', () => {
  it.each([
    [404, 'Page not found', 'not-found', 'peek'],
    [403, 'You do not have access', 'no-access', 'tug'],
    [429, 'Too many requests', 'failed', 'beat'],
    [500, 'Something went wrong', 'failed', 'plug'],
  ])('renders %i on the StateView with one outline action', (status, title, state, act) => {
    const html = renderErrorPage({ status, nonce: NONCE });
    expect(h1(view(html))).toBe(title);
    expect(view(html)).toContain(`data-state="${state}" data-size="hosted"`);
    expect(scene(html)).toBe(act);
    expect(html).not.toMatch(/class="btn"/);
    expect(html.match(/class="btn outline"/g)).toHaveLength(status === 403 ? 2 : 1);
  });

  it('keeps the 403 sign-out form and its save script', () => {
    const html = renderErrorPage({ status: 403, nonce: NONCE });
    expect(html).toContain('action="/auth/logout?next=%2Flogin"');
    expect(html).toContain('<script src="/p/save.js" defer></script>');
  });

  it('says how long to wait on a 429', () => {
    expect(renderErrorPage({ status: 429, nonce: NONCE, retryAfter: 600 })).toContain(
      'Try again in 10 minutes.',
    );
  });

  it('names the dead pass or bundle link as not found, with one way on', () => {
    const pass = renderNotFoundPage(NONCE);
    expect(h1(view(pass))).toBe('This pass link does not work');
    expect(h1(view(renderNotFoundPage(NONCE, undefined, { what: 'bundle' })))).toBe(
      'This bundle link does not work',
    );
    expect(view(pass)).toContain('data-state="not-found"');
    expect(view(pass)).toContain('href="/login?next=/&amp;reason=link"');
  });

  it.each([
    ['expired', 'not-found', true],
    ['closed', 'no-access', false],
    ['device_limit', 'failed', false],
  ] as const)('shows a refused join (%s) as %s', (reason, state, action) => {
    const html = renderJoinPage({ kind: 'refused', reason }, NONCE);
    expect(view(html)).toContain(`data-state="${state}"`);
    expect(view(html).includes('class="btn outline"')).toBe(action);
  });
});
