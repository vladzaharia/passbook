import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TourDefinition } from '../../../shared/tours/types.ts';
import { setPerson } from '../../lib/person.ts';
import { type TourEnd, TourHost, useTours } from './tour-host.tsx';
import { POINTER_FADE_MS, POINTER_MS, ToursButton, ToursPointer } from './tours-button.tsx';

const route = vi.hoisted(() => ({ pathname: '/admin/o/o1' }));
const engine = vi.hoisted(() => ({
  props: null as null | {
    onEnd: (t: TourDefinition, e: TourEnd, step: number) => void;
  },
}));
const toast = vi.hoisted(() => ({ success: vi.fn() }));
const save = vi.hoisted(() => vi.fn());

vi.mock('@tanstack/react-router', () => ({
  useRouterState: ({ select }: { select: (r: unknown) => unknown }) =>
    select({ location: { pathname: route.pathname } }),
}));
vi.mock('../../lib/session.ts', () => ({ useSession: () => ({ authed: { user: { id: 'u1' } } }) }));
vi.mock('../../lib/org-filter.tsx', () => ({
  useAdminScope: () => ({ kind: 'org', orgId: 'o1' }),
  useOrgScope: () => ({ membership: { testOnly: false } }),
}));
vi.mock('./progress.ts', async (orig) => ({
  ...(await orig<typeof import('./progress.ts')>()),
  useTourProgress: () => ({ progress: {}, settled: false }),
  useSetTourProgress: () => save,
}));
vi.mock('../toaster.tsx', () => ({ toast }));
vi.mock('./engine/engine.tsx', () => ({
  TourEngine: (props: typeof engine.props) => {
    engine.props = props;
    return null;
  },
}));
vi.mock('./engine/welcome-dialog.tsx', () => ({ WelcomeDialog: () => null }));
vi.mock('../lesson/progress.ts', () => ({
  useLessonProgress: () => ({ progress: {}, settled: false }),
  useSetLessonProgress: () => vi.fn(),
}));
vi.mock('../lesson/runtime.tsx', () => ({ LessonRuntime: () => null }));
vi.mock('./engine/tours-menu.tsx', () => ({ ToursMenu: () => <div>menu</div> }));

const TOUR = { id: 'passes', version: 1, offer: 'chip', steps: [] } as unknown as TourDefinition;
const KEY = 'wl-tours-pointer:u1';

function Starter() {
  const tours = useTours();
  return (
    <button type="button" onClick={() => tours?.start('passes')}>
      start
    </button>
  );
}

function host() {
  return (
    <TourHost>
      <Starter />
      <ToursButton />
      <ToursPointer className="sm:hidden" />
    </TourHost>
  );
}

const flush = () => act(async () => {});
const pointers = () => screen.queryAllByText('Rehearsal is here');

/** Starts a tour, so the engine mounts, and ends it early. */
async function endEarly(end: TourEnd = 'dismissed') {
  const view = render(host());
  act(() => screen.getByText('start').click());
  await flush();
  await flush();
  expect(engine.props).not.toBeNull();
  act(() => engine.props?.onEnd(TOUR, end, 1));
  await act(async () => {
    vi.advanceTimersByTime(0);
  });
  return view;
}

beforeEach(() => {
  setPerson('u1');
  localStorage.clear();
  route.pathname = '/admin/o/o1';
  engine.props = null;
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('Rehearsal pointer', () => {
  it('shows after an early end, counts as seen at once and is a status', async () => {
    await endEarly();
    expect(pointers().length).toBeGreaterThan(0);
    expect(screen.getAllByRole('status').length).toBeGreaterThan(0);
    expect(localStorage.getItem(KEY)).toBe('1');
  });

  it('is not raised when the tour finishes', async () => {
    await endEarly('done');
    expect(pointers()).toHaveLength(0);
  });

  it('fades out by itself after the timeout', async () => {
    await endEarly();
    act(() => vi.advanceTimersByTime(POINTER_MS - 1));
    expect(pointers().length).toBeGreaterThan(0);
    expect(document.querySelector('[data-leaving]')).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(document.querySelector('[data-leaving]')).not.toBeNull();
    act(() => vi.advanceTimersByTime(POINTER_FADE_MS));
    expect(pointers()).toHaveLength(0);
  });

  it('goes at once under reduced motion, with no fade', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    await endEarly();
    act(() => vi.advanceTimersByTime(POINTER_MS));
    expect(pointers()).toHaveLength(0);
    vi.unstubAllGlobals();
  });

  it('goes on an outside pointerdown', async () => {
    await endEarly();
    act(() => {
      fireEvent.pointerDown(document.body);
    });
    expect(pointers()).toHaveLength(0);
  });

  it('goes on a key press', async () => {
    await endEarly();
    act(() => {
      fireEvent.keyDown(document.body, { key: 'a' });
    });
    expect(pointers()).toHaveLength(0);
  });

  it('goes on route navigation', async () => {
    const { rerender } = await endEarly();
    route.pathname = '/admin/o/o1/passes';
    rerender(host());
    expect(pointers()).toHaveLength(0);
  });

  it('is not shown again after a remount', async () => {
    const first = await endEarly();
    act(() => {
      fireEvent.pointerDown(document.body);
    });
    first.unmount();
    engine.props = null;
    await endEarly();
    expect(pointers()).toHaveLength(0);
  });

  it('is not shown again after a reload that never dismissed it', async () => {
    const first = await endEarly();
    first.unmount();
    engine.props = null;
    await endEarly();
    expect(pointers()).toHaveLength(0);
  });

  it('is cleared when the Rehearsal menu opens', async () => {
    await endEarly();
    expect(pointers().length).toBeGreaterThan(0);
    act(() => {
      screen.getByRole('button', { name: 'Rehearsal' }).click();
    });
    expect(pointers()).toHaveLength(0);
  });
});
