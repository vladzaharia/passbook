import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TourHost, useTours } from './tour-host.tsx';

const m = vi.hoisted(() => ({
  mode: 'live' as 'live' | 'test',
  caps: ['org:read'] as string[],
  lessons: {} as Record<string, unknown>,
  settled: false,
  setMode: vi.fn(),
  request: null as null | { lessonId: string; context: unknown; nonce: number },
  control: { pauseForTour: vi.fn(() => true), resume: vi.fn() },
  onEnd: null as null | ((nonce: number) => void),
  scope: { kind: 'org', orgId: 'o1' } as null | { kind: string; orgId?: string },
}));

vi.mock('@tanstack/react-router', () => ({
  useRouterState: ({ select }: { select: (r: unknown) => unknown }) =>
    select({ location: { pathname: '/admin/o/o1' }, matches: [] }),
}));
vi.mock('../../lib/session.ts', () => ({ useSession: () => ({ authed: { user: { id: 'u1' } } }) }));
vi.mock('../../lib/org-filter.tsx', () => ({
  useAdminScope: () => m.scope,
  useOrgScope: () => ({ membership: { testOnly: false, capabilities: m.caps } }),
}));
vi.mock('../../lib/mode.ts', () => ({ getMode: () => m.mode, setMode: m.setMode }));
vi.mock('./progress.ts', async (orig) => ({
  ...(await orig<typeof import('./progress.ts')>()),
  useTourProgress: () => ({ progress: {}, settled: false }),
  useSetTourProgress: () => vi.fn(),
}));
vi.mock('../lesson/progress.ts', () => ({
  useLessonProgress: () => ({ progress: m.lessons, settled: m.settled }),
  useSetLessonProgress: () => vi.fn(),
}));
vi.mock('../toaster.tsx', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('./engine/engine.tsx', () => ({ TourEngine: () => null }));
vi.mock('./engine/welcome-dialog.tsx', () => ({ WelcomeDialog: () => null }));
vi.mock('../lesson/runtime.tsx', () => ({
  LessonRuntime: (p: {
    request: { lessonId: string; context: unknown; nonce: number };
    control: { current: unknown };
    onEnd: (n: number) => void;
  }) => {
    m.request = p.request;
    m.onEnd = p.onEnd;
    p.control.current = m.control;
    return <div>lesson</div>;
  },
}));

function Starter() {
  const tours = useTours();
  return (
    <>
      <button
        type="button"
        onClick={() => tours?.startLesson('rehearsal-sample', { context: { passId: 'p1' } })}
      >
        lesson
      </button>
      <button type="button" onClick={() => tours?.startLesson('open-the-lobby')}>
        lobby bare
      </button>
      <button
        type="button"
        onClick={() => tours?.startLesson('open-the-lobby', { context: { deviceId: 'd1' } })}
      >
        lobby device
      </button>
      <button type="button" onClick={() => tours?.start('passes')}>
        tour
      </button>
      <output>{tours?.activeLesson ?? 'none'}</output>
      <i>{String(tours?.canStartLesson('rehearsal-sample'))}</i>
    </>
  );
}

const flush = () => act(async () => {});
const mount = () =>
  render(
    <TourHost>
      <Starter />
    </TourHost>,
  );
const active = () => screen.getByRole('status').textContent;

beforeEach(() => {
  m.mode = 'live';
  m.caps = ['org:read'];
  m.lessons = {};
  m.settled = false;
  m.scope = { kind: 'org', orgId: 'o1' };
  m.request = null;
});
afterEach(() => vi.clearAllMocks());

describe('startLesson', () => {
  it('switches an org lesson to Test and passes the context', async () => {
    mount();
    act(() => screen.getByText('lesson').click());
    await flush();
    expect(m.setMode).toHaveBeenCalledWith('test');
    expect(m.request?.lessonId).toBe('rehearsal-sample');
    expect(m.request?.context).toEqual({ passId: 'p1' });
    expect(active()).toBe('rehearsal-sample');
  });

  it('does not start a lesson that needs a device without one, nor flip the mode', async () => {
    m.caps = ['org:read', 'scanning:manage'];
    mount();
    act(() => screen.getByText('lobby bare').click());
    await flush();
    expect(m.setMode).not.toHaveBeenCalled();
    expect(m.request).toBeNull();
    expect(active()).toBe('none');
    act(() => screen.getByText('lobby device').click());
    await flush();
    expect(m.request?.context).toEqual({ deviceId: 'd1' });
  });

  it('leaves Test mode alone when already in it', async () => {
    m.mode = 'test';
    mount();
    act(() => screen.getByText('lesson').click());
    await flush();
    expect(m.setMode).not.toHaveBeenCalled();
  });

  it('clears the active lesson when the runtime ends it', async () => {
    mount();
    act(() => screen.getByText('lesson').click());
    await flush();
    act(() => m.onEnd?.(m.request?.nonce ?? -1));
    await flush();
    expect(active()).toBe('none');
  });

  it('pauses the lesson while a tour runs', async () => {
    mount();
    act(() => screen.getByText('lesson').click());
    await flush();
    act(() => screen.getByText('tour').click());
    await flush();
    expect(m.control.pauseForTour).toHaveBeenCalledOnce();
  });

  it('keeps the lesson through a bare link that has no scope for one render', async () => {
    const view = mount();
    act(() => screen.getByText('lesson').click());
    await flush();
    m.scope = null;
    view.rerender(
      <TourHost>
        <Starter />
      </TourHost>,
    );
    await flush();
    expect(screen.getByText('lesson', { selector: 'div' })).toBeTruthy();
    expect(active()).toBe('rehearsal-sample');
  });

  it('ends the lesson when the page stays unscoped past the grace', async () => {
    vi.useFakeTimers();
    try {
      const view = mount();
      act(() => screen.getByText('lesson').click());
      await flush();
      m.scope = null;
      view.rerender(
        <TourHost>
          <Starter />
        </TourHost>,
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
      expect(screen.queryByText('lesson', { selector: 'div' })).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('resumes a started lesson on load, in Test, with its stored context', async () => {
    m.mode = 'test';
    m.settled = true;
    m.lessons = {
      'rehearsal-sample': {
        kind: 'lesson',
        status: 'started',
        step: 1,
        chapter: 0,
        version: 1,
        context: { passId: 'p9' },
        updatedAt: 5,
      },
    };
    mount();
    await flush();
    expect(m.request?.lessonId).toBe('rehearsal-sample');
    expect(m.request?.context).toEqual({ passId: 'p9' });
  });

  it('does not resume in Live', async () => {
    m.settled = true;
    m.lessons = {
      'rehearsal-sample': {
        kind: 'lesson',
        status: 'started',
        step: 1,
        chapter: 0,
        version: 1,
        context: null,
        updatedAt: 5,
      },
    };
    mount();
    await flush();
    expect(m.request).toBeNull();
  });

  it('does not start a lesson the person lacks the capability for', async () => {
    m.caps = [];
    mount();
    expect(screen.getByText('false')).toBeTruthy();
    act(() => screen.getByText('lesson').click());
    await flush();
    expect(m.request).toBeNull();
    expect(active()).toBe('none');
  });

  it('does not start an org lesson on a platform page, and sends no context there', async () => {
    m.scope = { kind: 'platform' };
    mount();
    act(() => screen.getByText('lesson').click());
    await flush();
    expect(m.request).toBeNull();
  });
});
