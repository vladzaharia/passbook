import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LessonRuntimeProps } from './runtime.tsx';

const h = vi.hoisted(() => ({
  deps: null as null | Record<string, (...a: never[]) => unknown>,
  engine: null as null | {
    start: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
    actions: Record<string, ReturnType<typeof vi.fn>>;
    view: unknown;
    listeners: Set<() => void>;
  },
  api: {
    makeKit: vi.fn(),
    markMade: vi.fn(),
    keepMade: vi.fn(),
    discardMade: vi.fn(),
  },
  toast: { success: vi.fn(), error: vi.fn() },
  save: vi.fn(),
}));

const DEF = {
  id: 'rehearsal-sample',
  version: 1,
  blockedUntil: 'marker:rehearsal-sample',
  chapters: [
    { title: 'One', needs: ['template'], steps: [] },
    { title: 'Two', needs: ['pass:alex'], steps: [] },
  ],
};

vi.mock('@tanstack/react-router', () => ({
  useRouter: () => ({
    state: { matches: [{ routeId: '/admin/o/$orgId/', params: { orgId: 'o1' } }] },
    subscribe: () => () => undefined,
    navigate: vi.fn(),
  }),
}));
vi.mock('../../../generated/tour-loaders.ts', () => ({
  LESSON_LOADERS: { 'rehearsal-sample': async () => ({ lesson: DEF }) },
}));
vi.mock('../../../generated/lesson-adapters.ts', () => ({ ENTITY_ADAPTERS: {} }));
vi.mock('./practice-api.ts', () => h.api);
vi.mock('../toaster.tsx', () => ({ toast: h.toast }));
vi.mock('./progress.ts', () => ({ useSetLessonProgress: () => h.save }));
vi.mock('./panel.tsx', () => ({ LessonPanel: () => <div>panel</div> }));
vi.mock('../tour/engine/spotlight.tsx', () => ({ Spotlight: () => null }));
vi.mock('./create-store.ts', () => ({
  createLessonStore: (deps: NonNullable<typeof h.deps>) => {
    h.deps = deps;
    const listeners = new Set<() => void>();
    const engine = {
      start: vi.fn(),
      stop: vi.fn(),
      end: vi.fn(),
      view: null as unknown,
      listeners,
      subscribe: (l: () => void) => {
        listeners.add(l);
        return () => void listeners.delete(l);
      },
      getSnapshot: () => engine.view,
      actions: {
        pause: vi.fn(),
        resume: vi.fn(),
        setCollapsed: vi.fn(),
        keep: vi.fn(),
      },
    };
    h.engine = engine;
    return engine;
  },
}));

const { LessonRuntime } = await import('./runtime.tsx');
const { setDock } = await import('./dock-store.ts');

const dep = (name: string) => {
  const fn = h.deps?.[name];
  if (!fn) throw new Error(`no dep ${name}`);
  return fn as unknown as (...a: unknown[]) => unknown;
};
const flush = () => act(async () => {});

function mount(over: Partial<LessonRuntimeProps> = {}) {
  const props: LessonRuntimeProps = {
    request: { lessonId: 'rehearsal-sample', context: null, nonce: 1 },
    orgId: 'o1',
    where: { kind: 'org', caps: ['org:read'] },
    control: { current: null },
    startLesson: vi.fn(),
    closeMenu: vi.fn(),
    onEnd: vi.fn(),
    ...over,
  };
  const qc = new QueryClient();
  const wrap = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
  return { props, ...render(<LessonRuntime {...props} />, { wrapper: wrap }) };
}

beforeEach(() => {
  h.api.makeKit.mockResolvedValue({ template: 't1' });
  h.api.keepMade.mockResolvedValue({ kept: 2 });
  h.api.discardMade.mockResolvedValue({ discarded: 1, failed: [] });
  h.api.markMade.mockResolvedValue(undefined);
});
afterEach(() => {
  vi.clearAllMocks();
  h.deps = null;
  h.engine = null;
  setDock({ active: null, step: null });
});

describe('LessonRuntime', () => {
  it('makes the kit for the first chapter, then starts the engine', async () => {
    mount();
    await flush();
    expect(h.api.makeKit).toHaveBeenCalledWith('o1', 'rehearsal-sample', ['template']);
    expect(h.engine?.start).toHaveBeenCalledOnce();
    expect(h.engine?.start.mock.calls[0]?.[1]).toEqual({ context: null, resume: undefined });
  });

  it('makes the next chapter pieces when a chapter is saved', async () => {
    mount();
    await flush();
    h.api.makeKit.mockResolvedValue({ 'pass:alex': 'p1' });
    dep('save')('rehearsal-sample', { chapter: 0 });
    await flush();
    expect(h.api.makeKit).toHaveBeenCalledWith('o1', 'rehearsal-sample', ['pass:alex']);
  });

  it('stops with a toast when the kit cannot be made', async () => {
    h.api.makeKit.mockRejectedValue(new Error('no'));
    const { props } = mount();
    await flush();
    expect(h.engine).toBeNull();
    expect(h.toast.error).toHaveBeenCalled();
    expect(props.onEnd).toHaveBeenCalledWith(1);
  });

  it('asks for no kit and no context off an org page', async () => {
    mount({ orgId: null });
    await flush();
    expect(h.api.makeKit).not.toHaveBeenCalled();
    dep('onMade')('rehearsal-sample', {
      kind: 'pass',
      id: 'p',
    });
    expect(h.api.markMade).not.toHaveBeenCalled();
  });

  it('honours the blocker outside a dev build, and runs blocked lessons in one', async () => {
    mount();
    await flush();
    const isBlocked = dep('isBlocked') as unknown as (u: string) => boolean;
    vi.stubEnv('DEV', false);
    expect(isBlocked('marker:rehearsal-sample')).toBe(true);
    expect(isBlocked('marker:other')).toBe(false);
    vi.stubEnv('DEV', true);
    expect(isBlocked('marker:rehearsal-sample')).toBe(false);
    vi.unstubAllEnvs();
  });

  it('toasts once when a later chapter kit fails', async () => {
    mount();
    await flush();
    h.api.makeKit.mockRejectedValue(new Error('no'));
    dep('save')('rehearsal-sample', { chapter: 0 });
    dep('save')('rehearsal-sample', { chapter: 1 });
    await flush();
    expect(h.toast.error).toHaveBeenCalledTimes(1);
  });

  it('closes the Rehearsal menu when the lesson finishes, once', async () => {
    const { props } = mount();
    await flush();
    if (!h.engine) throw new Error('no engine');
    h.engine.view = { lessonId: 'rehearsal-sample', phase: 'finished', step: null };
    act(() => {
      for (const l of h.engine?.listeners ?? []) l();
      for (const l of h.engine?.listeners ?? []) l();
    });
    expect(props.closeMenu).toHaveBeenCalledOnce();
  });

  it('starts folded on a phone', async () => {
    const prior = window.matchMedia;
    window.matchMedia = (() => ({ matches: true })) as unknown as typeof window.matchMedia;
    try {
      mount();
      await flush();
      expect(h.engine?.actions.setCollapsed).toHaveBeenCalledWith(true);
    } finally {
      window.matchMedia = prior;
    }
  });

  it('marks, keeps and discards through the practice API', async () => {
    mount();
    await flush();
    dep('onMade')('rehearsal-sample', {
      name: 'x',
      kind: 'pass',
      id: 'p1',
    });
    expect(h.api.markMade).toHaveBeenCalledWith('o1', 'rehearsal-sample', 'pass', 'p1');
    dep('onKeep')('rehearsal-sample');
    dep('onDiscard')('rehearsal-sample');
    await flush();
    expect(h.toast.success).toHaveBeenCalledWith('Kept 2 items');
    expect(h.toast.success).toHaveBeenCalledWith('Discarded 1 item');
  });

  it('hands the mark promise to the store, and toasts when the server refuses', async () => {
    h.api.markMade.mockRejectedValue(new Error('no'));
    mount();
    await flush();
    const mark = { name: 'x', kind: 'pass', id: 'p1' };
    await expect(dep('onMade')('rehearsal-sample', mark)).rejects.toThrow('no');
    dep('onMarkFailed')('rehearsal-sample', new Error('no'));
    expect(h.toast.error).toHaveBeenCalledWith(
      expect.any(Error),
      'Could not save that step. Try again',
      undefined,
      'lesson-mark-failed',
    );
  });

  it('shows one toast for a failing step: every failure replaces the same id', async () => {
    mount();
    await flush();
    dep('onMarkFailed')('rehearsal-sample', new Error('a'));
    dep('onMarkFailed')('rehearsal-sample', new Error('b'));
    const ids = h.toast.error.mock.calls.map((c: unknown[]) => c[3]);
    expect(ids).toEqual(['lesson-mark-failed', 'lesson-mark-failed']);
  });

  it('stamps a new start, and a resume reads the stamp or admits all', async () => {
    localStorage.clear();
    const { lessonStart } = await import('./start-stamp.ts');
    const before = Date.now();
    mount();
    await flush();
    const stamp = lessonStart();
    expect(stamp).toBeGreaterThan(0);
    expect(stamp).toBeLessThanOrEqual(before);
    mount({
      request: {
        lessonId: 'rehearsal-sample',
        context: null,
        nonce: 2,
        resume: { step: 1, chapter: 0, version: 1, context: null },
      },
    });
    await flush();
    expect(lessonStart()).toBe(stamp);
    localStorage.clear();
    mount({
      request: {
        lessonId: 'rehearsal-sample',
        context: null,
        nonce: 3,
        resume: { step: 1, chapter: 0, version: 1, context: null },
      },
    });
    await flush();
    expect(lessonStart()).toBeGreaterThan(Date.now() - 120_000);
    expect(lessonStart()).toBeGreaterThan(0);
    expect(
      Object.keys(localStorage).some((k) => k.startsWith('wl-lesson-start:rehearsal-sample')),
    ).toBe(true);
  });

  it('says so when a discard leaves items behind', async () => {
    h.api.discardMade.mockResolvedValue({
      discarded: 0,
      failed: [{ kind: 'pass', id: 'p', reason: 'LIVE' }],
    });
    mount();
    await flush();
    dep('onDiscard')('rehearsal-sample');
    await flush();
    expect(h.toast.error).toHaveBeenCalled();
  });

  it('starts the next lesson through the host', async () => {
    const { props } = mount();
    await flush();
    dep('onStartNext')('rehearsal-sample', 'b');
    dep('onStartNext')('rehearsal-sample', null);
    expect(props.startLesson).toHaveBeenCalledTimes(1);
    expect(props.startLesson).toHaveBeenCalledWith('b');
  });

  it('lets a tour pause the lesson, once, and not a lesson already paused', async () => {
    const { props } = mount();
    await flush();
    const ctl = props.control.current;
    expect(ctl?.pauseForTour()).toBe(false);
    if (h.engine) h.engine.view = { lessonId: 'rehearsal-sample', phase: 'step', step: null };
    expect(ctl?.pauseForTour()).toBe(true);
    expect(h.engine?.actions.pause).toHaveBeenCalledOnce();
    if (h.engine) h.engine.view = { lessonId: 'rehearsal-sample', phase: 'paused', step: null };
    expect(ctl?.pauseForTour()).toBe(false);
  });

  it('tells the host when the lesson ends', async () => {
    const { props, unmount } = mount();
    await flush();
    act(() => {
      if (h.engine) h.engine.view = { lessonId: 'rehearsal-sample', phase: 'step', step: null };
      for (const l of h.engine?.listeners ?? []) l();
    });
    expect(props.onEnd).not.toHaveBeenCalled();
    act(() => {
      if (h.engine) h.engine.view = null;
      for (const l of h.engine?.listeners ?? []) l();
    });
    expect(props.onEnd).toHaveBeenCalledWith(1);
    unmount();
    expect(h.engine?.stop).toHaveBeenCalled();
  });
});
