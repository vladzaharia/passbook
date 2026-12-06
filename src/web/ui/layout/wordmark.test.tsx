import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import { renderApp } from '../../lib/test-utils.tsx';

afterEach(() => vi.unstubAllGlobals());

/** The buddy's face, decorative: three passes, two eyes (one winks), a smile. */
function expectFace(link: HTMLElement, size: 'size-5' | 'size-6' = 'size-5') {
  const svgs = link.querySelectorAll(':scope > svg');
  expect(svgs).toHaveLength(1);
  const mark = svgs[0] as SVGSVGElement;
  expect(mark).toHaveClass('wl-mark', 'text-accent-fg', size);
  expect(mark).toHaveAttribute('aria-hidden', 'true');
  expect(mark).toHaveAttribute('viewBox', '0 0 20 20');
  expect(mark.querySelectorAll('[data-p]')).toHaveLength(3);
  expect(mark.querySelectorAll('circle')).toHaveLength(2);
  expect(mark.querySelectorAll('[data-wink]')).toHaveLength(1);
  expect(mark.querySelector('.lucide')).toBeNull();
  return mark;
}

describe('every wordmark wears the face', () => {
  it('names its surface after a hidden rule, and the link says both', async () => {
    await renderApp('/admin', { session: 'admin' });
    const [link] = await screen.findAllByRole('link', { name: 'PassBook Console' });
    const spans = Array.from((link as HTMLElement).querySelectorAll(':scope > span[aria-hidden]'));
    expect(spans).toHaveLength(2);
    expect(spans[0]).toHaveClass('w-px', 'bg-border');
    expect(spans[1]).toHaveTextContent('Console');
    expect(spans[1]).toHaveClass('uppercase', 'text-xs', 'text-fg-muted');
  });

  it('in the phone top bar, the rule and the surface name drop below 26 rem; the sidebar keeps them', async () => {
    await renderApp('/admin', { session: 'admin' });
    const links = await screen.findAllByRole('link', { name: 'PassBook Console' });
    const hidden = links.map((link) =>
      Array.from(link.querySelectorAll(':scope > span[aria-hidden]')).map((span) =>
        span.classList.contains('max-[26rem]:hidden'),
      ),
    );
    expect(hidden).toEqual([
      [false, false],
      [true, true],
    ]);
  });

  it('in the admin sidebar and the nav sheet, which never says hello', async () => {
    await renderApp('/admin', { session: 'admin' });
    const [sidebar] = await screen.findAllByRole('link', { name: 'PassBook Console' });
    expect(sidebar).toHaveAttribute('href', '/admin/platform');
    expectFace(sidebar as HTMLElement);
    await userEvent.click(screen.getByRole('button', { name: 'Menu' }));
    const sheet = await screen.findByRole('dialog');
    const mark = expectFace(within(sheet).getByRole('link', { name: 'PassBook Console' }));
    expect(mark).not.toHaveAttribute('data-hello');
  });

  it('in the admin bar, the name collapses to the mark on a crowded phone but stays the link name', async () => {
    await renderApp('/admin', { session: 'admin' });
    const links = await screen.findAllByRole('link', { name: 'PassBook Console' });
    const bar = links.find((l) => l.closest('[data-menubar]')) as HTMLElement;
    expect(bar.querySelector('span')).toHaveClass(
      'group-has-[[data-bar-extra],[data-operation-tray]]/bar:max-[26rem]:sr-only',
    );
    expect(bar.closest('.group\\/bar')).not.toBeNull();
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
