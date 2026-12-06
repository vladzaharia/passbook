import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import { renderApp } from '../../lib/test-utils.tsx';

afterEach(() => vi.unstubAllGlobals());

/** The buddy's face, decorative: three passes, two eyes (one winks), a smile. */
function expectFace(link: HTMLElement, size: 'size-5' | 'size-6' | null = 'size-5') {
  const svgs = link.querySelectorAll('svg.wl-mark');
  expect(svgs).toHaveLength(1);
  const mark = svgs[0] as SVGSVGElement;
  expect(mark).toHaveClass('wl-mark', 'text-accent-fg');
  if (size) expect(mark).toHaveClass(size);
  expect(mark).toHaveAttribute('aria-hidden', 'true');
  expect(mark).toHaveAttribute('viewBox', '0 0 20 20');
  expect(mark.querySelectorAll('[data-p]')).toHaveLength(3);
  expect(mark.querySelectorAll('circle')).toHaveLength(2);
  expect(mark.querySelectorAll('[data-wink]')).toHaveLength(1);
  expect(mark.querySelector('.lucide')).toBeNull();
  return mark;
}

describe('every wordmark wears the face', () => {
  it('names its surface after a foil bar, and the link says both', async () => {
    await renderApp('/admin', { session: 'admin' });
    const [link] = await screen.findAllByRole('link', { name: 'PassBook Console' });
    const lockup = (link as HTMLElement).querySelector('.wl-lk') as HTMLElement;
    expect(lockup.querySelector('.wl-lk-bar')).toHaveAttribute('aria-hidden', 'true');
    const word = lockup.querySelector('.wl-lk-word') as HTMLElement;
    expect(word).toHaveTextContent('Console');
    expect(word).toHaveAttribute('aria-hidden', 'true');
  });

  it('in the phone top bar, "PassBook" drops below 26 rem and the mark, bar and word stay; the sidebar keeps it', async () => {
    await renderApp('/admin', { session: 'admin' });
    const links = await screen.findAllByRole('link', { name: 'PassBook Console' });
    const dropped = links.map((link) =>
      link
        .querySelector('.wl-lk > span:not([aria-hidden])')
        ?.classList.contains('max-[26rem]:sr-only'),
    );
    expect(dropped).toEqual([false, true]);
    for (const link of links) {
      expect(link.querySelector('.wl-lk-bar')).not.toBeNull();
      expect(link.querySelector('.wl-lk-word')).not.toBeNull();
    }
  });

  it('in the admin sidebar and the nav sheet, which never says hello', async () => {
    await renderApp('/admin', { session: 'admin' });
    const [sidebar] = await screen.findAllByRole('link', { name: 'PassBook Console' });
    expect(sidebar).toHaveAttribute('href', '/admin/platform');
    expectFace(sidebar as HTMLElement, null);
    await userEvent.click(screen.getByRole('button', { name: 'Menu' }));
    const sheet = await screen.findByRole('dialog');
    const mark = expectFace(within(sheet).getByRole('link', { name: 'PassBook Console' }), null);
    expect(mark).not.toHaveAttribute('data-hello');
  });

  it('in the portal header with its word on every page, pass views included', async () => {
    for (const path of ['/', '/account']) {
      const { container, unmount } = await renderApp(path, { session: 'user' });
      const mark = await screen.findByRole('link', { name: 'PassBook' });
      expect(mark).toHaveAttribute('href', '/');
      expectFace(mark);
      expect((await axe(container.querySelector('header') as HTMLElement)).violations).toEqual([]);
      unmount();
    }
  });

  it('on the sign-in band at 24 px', async () => {
    await renderApp('/login', { session: 'anon' });
    const band = (await screen.findByLabelText('Email')).ownerDocument.querySelector(
      '.wl-login-brand',
    ) as HTMLElement;
    expectFace(within(band).getByRole('link', { name: 'PassBook' }), 'size-6');
  });

  it('on the standalone error page', async () => {
    await renderApp('/', {
      handlers: { '/api/v1/session': () => new Response('boom', { status: 500 }) },
    });
    await screen.findByRole('heading', { name: 'Something broke on our side', level: 1 });
    expectFace(screen.getByRole('link', { name: 'PassBook' }));
  });
});
