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
