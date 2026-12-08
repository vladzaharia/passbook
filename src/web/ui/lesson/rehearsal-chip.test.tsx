import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { lessonMeta, lessonRow } from '../../rehearsal/fixtures.ts';
import { lessonsOnPage } from './catalog.ts';
import { ControlNote } from './control-note.tsx';
import { RehearsalChipView, useFirstSight } from './rehearsal-chip.tsx';

function withRouter(node: ReactNode) {
  const root = createRootRoute({ component: () => <>{node}</> });
  const router = createRouter({ routeTree: root, history: createMemoryHistory() });
  return render(<RouterProvider router={router} />);
}

afterEach(() => localStorage.clear());

const here = [
  lessonMeta('start-from-blueprint', { routes: ['/admin/o/$orgId/blueprints/'] }),
  lessonMeta('try-and-release', { minutes: 6, routes: ['/admin/o/$orgId/blueprints/'] }),
];

describe('chip by route', () => {
  it('lessons teach only the routes they name', () => {
    const all = [...here, lessonMeta('open-a-door', { routes: ['/admin/o/$orgId/scanning/'] })];
    expect(lessonsOnPage(all, '/admin/o/$orgId/blueprints/').map((l) => l.id)).toEqual([
      'start-from-blueprint',
      'try-and-release',
    ]);
    expect(lessonsOnPage(all, '/admin/o/$orgId/audit/')).toEqual([]);
  });

  it('shows nothing where no lesson teaches the page', () => {
    const { container } = withRouter(
      <RehearsalChipView lessons={[]} progress={{}} all={null} onStart={() => undefined} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('counts the lessons, lists them with progress, and starts one', async () => {
    const onStart = vi.fn();
    withRouter(
      <RehearsalChipView
        lessons={here}
        progress={{
          'start-from-blueprint': lessonRow({ tourId: 'start-from-blueprint', status: 'done' }),
        }}
        all={{ orgId: 'o1' }}
        onStart={onStart}
      />,
    );
    const chip = await screen.findByRole('button', { name: /Lessons here/ });
    expect(chip).toHaveTextContent('2');
    fireEvent.click(chip);
    expect(await screen.findByText('1 of 2')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /All lessons/ })).toHaveAttribute(
      'href',
      '/admin/o/o1/rehearsal',
    );
    fireEvent.click(screen.getByRole('button', { name: /try and release/ }));
    expect(onStart).toHaveBeenCalledWith('try-and-release');
  });

  it('pulses only when told to', async () => {
    const view = (pulse: boolean) => (
      <RehearsalChipView
        lessons={here}
        progress={{}}
        pulse={pulse}
        all={null}
        onStart={() => undefined}
      />
    );
    const { unmount } = withRouter(view(true));
    expect(await screen.findByRole('button', { name: /Lessons here/ })).toHaveAttribute(
      'data-pulse',
    );
    unmount();
    withRouter(view(false));
    expect(await screen.findByRole('button', { name: /Lessons here/ })).not.toHaveAttribute(
      'data-pulse',
    );
  });
});

describe('one-time pulse', () => {
  it('is true the first time and never again', () => {
    const first = renderHook(() => useFirstSight(true));
    expect(first.result.current).toBe(true);
    first.unmount();
    const again = renderHook(() => useFirstSight(true));
    expect(again.result.current).toBe(false);
  });

  it('waits while disabled and does not spend the mark', () => {
    const idle = renderHook(() => useFirstSight(false));
    expect(idle.result.current).toBe(false);
    act(() => idle.unmount());
    expect(renderHook(() => useFirstSight(true)).result.current).toBe(true);
  });
});

describe('ControlNote', () => {
  it('is a rehearsal-pink note', () => {
    render(<ControlNote>Practice only</ControlNote>);
    const note = screen.getByText('Practice only').closest('p');
    expect(note).toHaveAttribute('data-rehearsal');
    expect(note).toHaveClass('border-accent');
  });
});
