import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TourEngine } from './engine.tsx';

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  useRouterState: () => '/admin/o/1',
}));
vi.mock('../../../../generated/tour-loaders.ts', () => ({
  TOUR_LOADERS: {
    t: async () => ({
      tour: {
        id: 't',
        version: 1,
        title: 'T',
        where: '',
        scope: 'org',
        offer: 'chip',
        steps: [
          { target: 'one', kind: 'point', title: 'First', body: 'One.' },
          { target: 'two', kind: 'point', title: 'Second', body: 'Two.' },
        ],
      },
    }),
  },
}));

const rect = {
  width: 80,
  height: 30,
  top: 100,
  left: 100,
  right: 180,
  bottom: 130,
  x: 100,
  y: 100,
};
function target(id: string) {
  const el = document.createElement('button');
  el.dataset.tour = id;
  el.getBoundingClientRect = () => ({ ...rect, toJSON: () => rect }) as DOMRect;
  el.scrollIntoView = () => undefined;
  document.body.append(el);
}

beforeEach(() => {
  target('one');
  target('two');
});
afterEach(() => {
  for (const el of document.querySelectorAll('[data-tour]')) el.remove();
});

describe('TourEngine', () => {
  it('hides while a foreign dialog is open and returns when it closes', async () => {
    render(
      <TourEngine
        request={{ tourId: 't' }}
        root="/admin/o/1"
        sandbox={false}
        onStep={vi.fn()}
        onEnd={vi.fn()}
      />,
    );
    const heading = await screen.findByRole('heading', { name: 'First' });
    expect(heading.closest('[data-tour-own]')).toBeTruthy();

    const modal = document.createElement('div');
    modal.setAttribute('role', 'dialog');
    modal.dataset.state = 'open';
    await act(async () => {
      document.body.append(modal);
    });
    await waitFor(() => expect(document.querySelector('.wl-tour-layer[data-hidden]')).toBeTruthy());
    expect(screen.queryByRole('heading', { name: 'First' })).toBeNull();

    await act(async () => {
      modal.remove();
    });
    await waitFor(() => expect(screen.getByRole('heading', { name: 'First' })).toBeTruthy());
    expect(document.querySelector('.wl-tour-layer[data-hidden]')).toBeNull();
  });

  it('Esc ends the tour and focuses the Tours button', async () => {
    const button = document.createElement('button');
    button.dataset.tour = 'tours-button';
    document.body.append(button);
    const onEnd = vi.fn();
    render(
      <TourEngine
        request={{ tourId: 't' }}
        root="/admin/o/1"
        sandbox={false}
        onStep={vi.fn()}
        onEnd={onEnd}
      />,
    );
    const heading = await screen.findByRole('heading', { name: 'First' });
    await act(async () => {
      heading.focus();
      heading.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    await waitFor(() => expect(onEnd).toHaveBeenCalledWith(expect.anything(), 'dismissed', 0));
    await waitFor(() => expect(document.activeElement).toBe(button));
  });
});

describe('TourEngine page state', () => {
  const props = {
    request: { tourId: 't' },
    root: '/admin/o/1',
    sandbox: false,
    onStep: vi.fn(),
  };

  it('makes the page inert while a step shows, announces it, and restores everything', async () => {
    const page = document.createElement('main');
    page.id = 'page';
    document.body.append(page);
    const opener = document.createElement('button');
    page.append(opener);
    opener.focus();
    const { unmount } = render(<TourEngine {...props} onEnd={vi.fn()} />);
    await screen.findByRole('heading', { name: 'First' });
    await waitFor(() => expect(page.inert).toBe(true));
    const live = document.body.querySelector('[role="status"]');
    expect(live?.closest('[inert]')).toBeNull();
    await waitFor(() => expect(live?.textContent).toBe('Step 1 of 2: First'));
    unmount();
    expect(page.inert).toBe(false);
    expect(document.body.querySelector('[role="status"]')).toBeNull();
    page.remove();
  });

  it('returns focus to where it was when the tour finishes', async () => {
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    const onEnd = vi.fn();
    render(<TourEngine {...props} onEnd={onEnd} />);
    await screen.findByRole('heading', { name: 'First' });
    await act(async () => screen.getByRole('button', { name: 'Next' }).click());
    await screen.findByRole('heading', { name: 'Second' });
    await act(async () => screen.getByRole('button', { name: 'Done' }).click());
    await waitFor(() => expect(onEnd).toHaveBeenCalledWith(expect.anything(), 'done', 1));
    await waitFor(() => expect(document.activeElement).toBe(opener));
    opener.remove();
  });

  it('falls back to the Tours button when the opener is gone at the end', async () => {
    const button = document.createElement('button');
    button.dataset.tour = 'tours-button';
    document.body.append(button);
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    const onEnd = vi.fn();
    render(<TourEngine {...props} onEnd={onEnd} />);
    await screen.findByRole('heading', { name: 'First' });
    opener.remove();
    await act(async () => screen.getByRole('button', { name: 'Next' }).click());
    await screen.findByRole('heading', { name: 'Second' });
    await act(async () => screen.getByRole('button', { name: 'Done' }).click());
    await waitFor(() => expect(onEnd).toHaveBeenCalledWith(expect.anything(), 'done', 1));
    await waitFor(() => expect(document.activeElement).toBe(button));
    button.remove();
  });

  it('reports a tour that fails to load', async () => {
    const onFail = vi.fn();
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { TOUR_LOADERS } = await import('../../../../generated/tour-loaders.ts');
    (TOUR_LOADERS as Record<string, unknown>).bad = async () => {
      throw new Error('chunk 404');
    };
    render(<TourEngine {...props} request={{ tourId: 'bad' }} onEnd={vi.fn()} onFail={onFail} />);
    await waitFor(() => expect(onFail).toHaveBeenCalled());
    err.mockRestore();
  });
});
