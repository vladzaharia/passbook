import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TourHost, useTours } from './tour-host.tsx';

const m = vi.hoisted(() => ({
  mode: 'live' as 'live' | 'test',
  setMode: vi.fn(),
  request: null as null | { lessonId: string; context: unknown; nonce: number },
  control: { pauseForTour: vi.fn(() => true), resume: vi.fn() },
  onEnd: null as null | ((nonce: number) => void),
  scope: { kind: 'org', orgId: 'o1' } as null | { kind: 'org'; orgId: string },
}));

vi.mock('@tanstack/react-router', () => ({
  useRouterState: ({ select }: { select: (r: unknown) => unknown }) =>
    select({ location: { pathname: '/admin/o/o1' }, matches: [] }),
}));
vi.mock('../../lib/session.ts', () => ({ useSession: () => ({ authed: { user: { id: 'u1' } } }) }));
vi.mock('../../lib/org-filter.tsx', () => ({
  useAdminScope: () => m.scope ?? undefined,
  useOrgScope: () => ({ membership: { testOnly: false } }),
}));
vi.mock('../../lib/mode.ts', () => ({ getMode: () => m.mode, setMode: m.setMode }));
vi.mock('./progress.ts', async (orig) => ({
  ...(await orig<typeof import('./progress.ts')>()),
  useTourProgress: () => ({ progress: {}, settled: false }),
  useSetTourProgress: () => vi.fn(),
}));
vi.mock('../lesson/progress.ts', () => ({
  useLessonProgress: () => ({ progress: {}, settled: false }),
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
      <button type="button" onClick={() => tours?.start('passes')}>
        tour
      </button>
      <output>{tours?.activeLesson ?? 'none'}</output>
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
  m.request = null;
  m.scope = { kind: 'org', orgId: 'o1' };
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
});
