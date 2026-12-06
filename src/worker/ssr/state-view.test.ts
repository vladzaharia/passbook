import { type ComponentProps, createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ENDED_STATE } from '../../shared/state-presets.ts';
import { HOURGLASS } from '../../web/ui/art/wallet-states.tsx';
import { StateView } from '../../web/ui/state-view.tsx';
import { renderJoinPage } from './join-page.tsx';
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
    ['expired', 'not-found', true],
    ['closed', 'no-access', false],
    ['device_limit', 'failed', false],
  ] as const)('shows a refused join (%s) as %s', (reason, state, action) => {
    const html = renderJoinPage({ kind: 'refused', reason }, NONCE);
    expect(view(html)).toContain(`data-state="${state}"`);
    expect(view(html).includes('class="btn outline"')).toBe(action);
  });
});
