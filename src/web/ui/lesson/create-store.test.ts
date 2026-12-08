import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LessonDefinition } from '../../../shared/tours/lesson-types.ts';
import type { EntityAdapter } from './adapter.ts';
import { createLessonStore, type StoreDeps } from './create-store.ts';
import type { RouteRef } from './machine.ts';

const def: LessonDefinition = {
  id: 'demo',
  version: 2,
  title: 'Demo',
  area: 'x',
  minutes: 3,
  scope: 'org',
  paths: [],
  routes: [],
  needs: { caps: [] },
  chapters: [
    {
      title: 'One',
      result: 'r',
      minutes: 1,
      steps: [
        { kind: 'do', title: 'Press it', body: 'Press it.', target: 'go' },
        { kind: 'point', title: 'Read it', body: 'Read it.', target: 'note' },
        {
          kind: 'do',
          title: 'Make it',
          body: 'Make it.',
          target: 'make',
          check: { entity: 'template', where: { name: 'Gym' }, mark: 'tpl' },
        },
      ],
    },
    {
      title: 'Two',
      result: 'r',
      minutes: 1,
      blockedUntil: 'flag:later',
      steps: [{ kind: 'do', title: 'Fill', body: 'Fill.', target: 'fill' }],
    },
    {
      title: 'Three',
      result: 'r',
      minutes: 1,
      steps: [
        { kind: 'do', title: 'Last', body: 'Last.', target: 'last' },
        { kind: 'do', title: 'Final', body: 'Final.', target: 'final' },
      ],
    },
  ],
};

/** The same lesson, with a step that marks two rows at once. */
const multi: LessonDefinition = {
  ...def,
  chapters: [
    {
      ...(def.chapters[0] as LessonDefinition['chapters'][number]),
      steps: [
        ...(def.chapters[0]?.steps.slice(0, 2) ?? []),
        {
          kind: 'do',
          title: 'Make two',
          body: 'Make two.',
          target: 'make',
          check: {
            all: [
              { entity: 'template', where: { name: 'A' }, mark: 'a' },
              { entity: 'template', where: { name: 'B' }, mark: 'b' },
            ],
          },
        },
      ],
    },
    ...def.chapters.slice(1),
  ],
};

const html = (s: string) => {
  document.body.innerHTML = s;
};
const visible = (id: string, tag = 'button', label = id) =>
  `<${tag} data-tour="${id}" aria-label="${label}"></${tag}>`;

let route: RouteRef;
let routeListeners: Array<() => void>;
let rows: Array<Record<string, unknown>>;
let qc: QueryClient;
let saves: Array<[string, unknown]>;
let made: unknown[];
let blocked: Set<string>;
let deps: StoreDeps;
const adapter: EntityAdapter = {
  roots: [['tpl']],
  read: () => rows,
  refresh: async () => rows,
};

const go = (next: RouteRef) => {
  route = next;
  for (const l of routeListeners) l();
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    width: 10,
    height: 10,
  } as DOMRect);
  route = { id: '/admin/templates', params: {} };
  routeListeners = [];
  rows = [];
  qc = new QueryClient();
  saves = [];
  made = [];
  blocked = new Set(['flag:later']);
  deps = {
    qc,
    adapters: { template: adapter, pass: adapter, 'api-key': adapter } as StoreDeps['adapters'],
    scope: () => ({ orgId: 'o1' }),
    route: {
      current: () => route,
      subscribe: (l) => {
        routeListeners.push(l);
        return () => {
          routeListeners = routeListeners.filter((x) => x !== l);
        };
      },
    },
    isBlocked: (until) => until !== undefined && blocked.has(until),
    kit: () => ({}),
    save: (id, next) => void saves.push([id, next]),
    upNext: () => ({ id: 'next', title: 'Next' }),
    onMade: (_id, mark) => void made.push(mark),
    settleMs: 100,
    waitMs: 1000,
  };
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  document.body.innerHTML = '';
});

const click = (id: string) => document.querySelector<HTMLElement>(`[data-tour="${id}"]`)?.click();
const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms);

describe('start and the view', () => {
  it('is null before a lesson starts, then seeks the first control', () => {
    const store = createLessonStore(deps);
    expect(store.getSnapshot()).toBeNull();
    store.start(def);
    const view = store.getSnapshot();
    expect(view?.phase).toBe('seeking');
    expect(view?.step?.title).toBe('Press it');
    expect(view?.chapters.map((c) => c.state)).toEqual(['current', 'skipped', 'todo']);
    store.stop();
  });

  it('does not seek a control for an outside step, and holds it until its check passes', async () => {
    const outsideDef: LessonDefinition = {
      ...def,
      chapters: [
        {
          title: 'Out',
          result: 'r',
          minutes: 1,
          steps: [
            {
              kind: 'do',
              in: 'outside',
              title: 'Scan',
              body: 'Scan.',
              target: 'scan-pad',
              check: { entity: 'template', where: { name: 'Scanned' } },
            },
            { kind: 'do', in: 'outside', title: 'Again', body: 'Again.', target: 'scan-pad' },
            { kind: 'do', in: 'outside', title: 'Last', body: 'Last.', target: 'scan-pad' },
          ],
        },
      ],
    };
    const store = createLessonStore(deps);
    store.start(outsideDef);
    expect(store.getSnapshot()?.phase).toBe('step');
    expect(store.getSnapshot()?.step?.title).toBe('Scan');
    await tick(10_000);
    expect(store.getSnapshot()?.phase).toBe('step');
    expect(store.getSnapshot()?.step?.title).toBe('Scan');
    rows = [{ id: 't', name: 'Scanned' }];
    await qc
      .getMutationCache()
      .build(qc, { mutationFn: async () => 'ok' })
      .execute(undefined);
    await tick(130);
    expect(store.getSnapshot()?.phase).toBe('passed');
    store.stop();
  });

  it('finds the control, shows its words, and writes started once per step', () => {
    html(visible('go', 'button', 'Create template'));
    const store = createLessonStore(deps);
    const seen = vi.fn();
    store.subscribe(seen);
    store.start(def);
    expect(store.getSnapshot()?.phase).toBe('step');
    expect(store.getSnapshot()?.step?.control).toBe('Create template');
    expect(seen).toHaveBeenCalled();
    expect(saves).toEqual([
      [
        'demo',
        { status: 'started', step: 0, chapter: 0, version: 2, context: null, restart: true },
      ],
    ]);
    store.stop();
  });

  it('a snapshot is stable until something changes', () => {
    html(visible('go'));
    const store = createLessonStore(deps);
    store.start(def);
    expect(store.getSnapshot()).toBe(store.getSnapshot());
    store.stop();
  });

  it('unsubscribes a listener', () => {
    const store = createLessonStore(deps);
    const seen = vi.fn();
    const off = store.subscribe(seen);
    off();
    store.start(def);
    expect(seen).not.toHaveBeenCalled();
    store.stop();
  });
});

describe('a click step and a point step', () => {
  it('passes on the click, settles, then moves to the point step', async () => {
    html(visible('go') + visible('note'));
    const store = createLessonStore(deps);
    store.start(def);
    click('go');
    await tick(120);
    expect(store.getSnapshot()?.phase).toBe('passed');
    expect(store.getSnapshot()?.tick).toBe(1);
    await tick(100);
    expect(store.getSnapshot()?.step?.title).toBe('Read it');
    expect(store.getSnapshot()?.phase).toBe('step');
    store.stop();
  });

  it('Next on a point step passes it with no skipped mark and moves on at once', async () => {
    html(visible('note'));
    const store = createLessonStore(deps);
    store.start(def, { resume: { step: 1, chapter: 0, version: 2, context: null } });
    expect(store.getSnapshot()?.step?.point).toBe(true);
    store.actions.skip();
    expect(store.getSnapshot()?.step?.title).toBe('Make it');
    store.stop();
  });

  it('skip on a checked step moves on', () => {
    html(visible('go'));
    const store = createLessonStore(deps);
    store.start(def);
    store.actions.skip();
    expect(store.getSnapshot()?.step?.title).toBe('Read it');
    store.stop();
  });
});

describe('entity checks', () => {
  it('passes when the row appears after a mutation, and keeps it as made', async () => {
    html(visible('make'));
    const store = createLessonStore(deps);
    store.start(def, { resume: { step: 2, chapter: 0, version: 2, context: null } });
    expect(store.getSnapshot()?.phase).toBe('step');
    rows = [{ id: 't1', name: 'Gym' }];
    await qc
      .getMutationCache()
      .build(qc, { mutationFn: async () => 'ok' })
      .execute(undefined);
    await tick(130);
    expect(store.getSnapshot()?.phase).toBe('passed');
    expect(made).toEqual([{ name: 'tpl', kind: 'template', id: 't1' }]);
    await tick(100);
    // chapter two is held back by the flag, so the last chapter is next
    expect(store.getSnapshot()?.step?.title).toBe('Last');
    store.actions.skip();
    store.actions.skip();
    expect(store.getSnapshot()?.phase).toBe('finished');
    expect(store.getSnapshot()?.made).toEqual([{ id: 't1', kind: 'Template', label: 'Gym' }]);
    expect(store.getSnapshot()?.upNext).toEqual({ id: 'next', title: 'Next' });
    expect(saves.at(-1)).toEqual([
      'demo',
      { status: 'done', step: 5, chapter: 2, version: 2, context: null },
    ]);
    store.stop();
  });

  it('a refused mark does not pass the step; the next look tries again and passes', async () => {
    html(visible('make'));
    const failed: unknown[] = [];
    let refuse = true;
    deps.onMade = async (_id, mark) => {
      made.push(mark);
      if (refuse) throw new Error('refused');
    };
    deps.onMarkFailed = (_id, err) => void failed.push(err);
    const store = createLessonStore(deps);
    store.start(def, { resume: { step: 2, chapter: 0, version: 2, context: null } });
    rows = [{ id: 't1', name: 'Gym' }];
    const mutate = () =>
      qc
        .getMutationCache()
        .build(qc, { mutationFn: async () => 'ok' })
        .execute(undefined);
    await mutate();
    await tick(130);
    expect(failed).toHaveLength(1);
    expect(store.getSnapshot()?.phase).toBe('step');
    refuse = false;
    // The step tries again by itself after the wait.
    await tick(1000);
    expect(made).toHaveLength(2);
    expect(store.getSnapshot()?.phase).toBe('passed');
    store.stop();
  });

  describe('a refused mark', () => {
    const refusing = (status: number) => {
      html(visible('make'));
      const failed: unknown[] = [];
      deps.onMade = async (_id, mark) => {
        made.push(mark);
        throw Object.assign(new Error('refused'), { status });
      };
      deps.onMarkFailed = (_id, err) => void failed.push(err);
      const store = createLessonStore(deps);
      store.start(def, { resume: { step: 2, chapter: 0, version: 2, context: null } });
      rows = [{ id: 't1', name: 'Gym' }];
      const mutate = () =>
        qc
          .getMutationCache()
          .build(qc, { mutationFn: async () => 'ok' })
          .execute(undefined);
      return { store, failed, mutate };
    };

    it('a new valid row after a terminal refusal is sent and passes the step', async () => {
      const { store, failed, mutate } = refusing(422);
      await mutate();
      await tick(130);
      expect(failed).toHaveLength(1);
      expect(store.getSnapshot()?.failed).toBe(true);
      deps.onMade = async (_id, mark) => void made.push(mark);
      rows = [{ id: 't2', name: 'Gym' }, ...rows];
      await mutate();
      await tick(130);
      expect(made.map((m) => (m as { id: string }).id)).toEqual(['t1', 't2']);
      expect(store.getSnapshot()?.phase).toBe('passed');
      expect(store.getSnapshot()?.failed).toBe(false);
      store.stop();
    });

    it('tells the host when a later mark saves, so the error toast can go', async () => {
      const { store, failed, mutate } = refusing(503);
      const saved: string[] = [];
      deps.onMarkSaved = (id) => void saved.push(id);
      await mutate();
      await tick(130);
      expect(failed).toHaveLength(1);
      deps.onMade = async (_id, mark) => void made.push(mark);
      await tick(1000);
      expect(saved).toEqual(['demo']);
      expect(store.getSnapshot()?.phase).toBe('passed');
      store.stop();
    });

    it('a terminal refusal POSTs once, even across page changes and later looks', async () => {
      const { store, failed, mutate } = refusing(422);
      await mutate();
      await tick(130);
      go({ id: '/admin/passes', params: {} });
      await tick(130);
      go({ id: '/admin/templates', params: {} });
      await mutate();
      await tick(20_000);
      expect(made).toHaveLength(1);
      expect(failed).toHaveLength(1);
      expect(store.getSnapshot()?.phase).toBe('step');
      expect(store.getSnapshot()?.failed).toBe(true);
      store.stop();
    });

    it('stops after 3 tries on transient errors, with a wait between them', async () => {
      const { store, failed, mutate } = refusing(503);
      await mutate();
      await tick(130);
      expect(made).toHaveLength(1);
      // A page change inside the wait does not send again.
      go({ id: '/admin/passes', params: {} });
      go({ id: '/admin/templates', params: {} });
      await tick(130);
      expect(made).toHaveLength(1);
      await tick(20_000);
      expect(made).toHaveLength(3);
      expect(failed).toHaveLength(3);
      go({ id: '/admin/passes', params: {} });
      await mutate();
      await tick(20_000);
      expect(made).toHaveLength(3);
      store.stop();
    });

    it('skipping the step takes the refusal and its toast away', async () => {
      const { store, failed, mutate } = refusing(422);
      const saved: string[] = [];
      deps.onMarkSaved = (id) => void saved.push(id);
      await mutate();
      await tick(130);
      expect(failed).toHaveLength(1);
      store.actions.skip();
      expect(saved).toEqual(['demo']);
      expect(store.getSnapshot()?.failed).toBe(false);
      store.stop();
    });

    it('skipping while a mark is saving leaves no toast when it then fails', async () => {
      html(visible('make'));
      const failed: unknown[] = [];
      let reject: (e: unknown) => void = () => {};
      deps.onMade = () =>
        new Promise<void>((_, rej) => {
          reject = rej;
        });
      deps.onMarkFailed = (_id, err) => void failed.push(err);
      const store = createLessonStore(deps);
      store.start(def, { resume: { step: 2, chapter: 0, version: 2, context: null } });
      rows = [{ id: 't1', name: 'Gym' }];
      await qc
        .getMutationCache()
        .build(qc, { mutationFn: async () => 'ok' })
        .execute(undefined);
      await tick(130);
      store.actions.skip();
      reject(Object.assign(new Error('refused'), { status: 422 }));
      await tick(130);
      expect(failed).toHaveLength(0);
      expect(store.getSnapshot()?.failed).toBe(false);
      store.stop();
    });

    it('a mark that half saves keeps the saved row and sends only the refused one again', async () => {
      html(visible('make'));
      const sent: string[] = [];
      let refuse = true;
      deps.onMade = async (_id, mark) => {
        sent.push(mark.id);
        if (mark.id === 't2' && refuse) throw Object.assign(new Error('refused'), { status: 503 });
      };
      const store = createLessonStore(deps);
      store.start(multi, { resume: { step: 2, chapter: 0, version: 2, context: null } });
      rows = [
        { id: 't1', name: 'A' },
        { id: 't2', name: 'B' },
      ];
      await qc
        .getMutationCache()
        .build(qc, { mutationFn: async () => 'ok' })
        .execute(undefined);
      await tick(130);
      expect(store.getSnapshot()?.phase).toBe('step');
      refuse = false;
      await tick(1000);
      expect(sent).toEqual(['t1', 't2', 't2']);
      expect(store.getSnapshot()?.phase).toBe('passed');
      store.stop();
    });

    it('a network error is retried, and a later success passes the step', async () => {
      const { store, mutate } = refusing(0);
      await mutate();
      await tick(130);
      deps.onMade = async (_id, mark) => void made.push(mark);
      await tick(1000);
      expect(made).toHaveLength(2);
      expect(store.getSnapshot()?.phase).toBe('passed');
      store.stop();
    });
  });

  it('a kind with no adapter or no scope reads as no rows', () => {
    html(visible('make'));
    deps.scope = () => null;
    const store = createLessonStore(deps);
    store.start(def, { resume: { step: 2, chapter: 0, version: 2, context: null } });
    expect(store.getSnapshot()?.phase).toBe('step');
    store.stop();
  });

  it('does not repeat the made entry for one mark', async () => {
    html(visible('make'));
    rows = [{ id: 't1', title: 'Named' }, { id: 't2' }];
    deps.adapters = { template: { ...adapter, read: () => rows } } as StoreDeps['adapters'];
    const store = createLessonStore({
      ...deps,
      adapters: deps.adapters,
    });
    store.start(def, { resume: { step: 2, chapter: 0, version: 2, context: null } });
    expect(made).toEqual([]);
    store.stop();
  });
});

describe('a missing control', () => {
  it('waits, then blocks and offers the next reachable chapter', async () => {
    const store = createLessonStore(deps);
    store.start(def);
    await tick(1000);
    const view = store.getSnapshot();
    expect(view?.phase).toBe('blocked');
    expect(view?.blocked).toEqual({ need: 'Press it', next: 'c2' });
    store.actions.nextChapter();
    expect(store.getSnapshot()?.step?.title).toBe('Last');
    store.stop();
  });

  it('a control that shows up late ends the wait', async () => {
    const store = createLessonStore(deps);
    store.start(def);
    await tick(500);
    html(visible('go'));
    await tick(130);
    expect(store.getSnapshot()?.phase).toBe('step');
    await tick(1000);
    expect(store.getSnapshot()?.phase).toBe('step');
    store.stop();
  });

  it('the last wait with a control found on the final look does not block', async () => {
    const store = createLessonStore(deps);
    store.start(def);
    await tick(990);
    html(visible('go'));
    await tick(20);
    expect(store.getSnapshot()?.phase).toBe('step');
    store.stop();
  });
});

describe('wrong turn', () => {
  it('leaving the step screen is a wrong turn; Back returns and seeks again', async () => {
    html(visible('go'));
    const navigate = vi.fn();
    const store = createLessonStore({ ...deps, navigate });
    store.start(def);
    expect(store.getSnapshot()?.phase).toBe('step');
    go({ id: '/admin/passes', params: {} });
    await tick(130);
    expect(store.getSnapshot()?.phase).toBe('wrongTurn');
    store.actions.back();
    expect(navigate).toHaveBeenCalledWith({ id: '/admin/templates', params: {} });
    expect(store.getSnapshot()?.phase).toBe('step');
    store.stop();
  });

  it('coming back by hand clears it', async () => {
    html(visible('go'));
    const store = createLessonStore(deps);
    store.start(def);
    go({ id: '/admin/passes', params: {} });
    await tick(130);
    expect(store.getSnapshot()?.phase).toBe('wrongTurn');
    go({ id: '/admin/templates', params: {} });
    await tick(130);
    expect(store.getSnapshot()?.phase).toBe('step');
    store.stop();
  });

  it('Back outside a wrong turn does not navigate', () => {
    html(visible('go'));
    const navigate = vi.fn();
    const store = createLessonStore({ ...deps, navigate });
    store.start(def);
    store.actions.back();
    expect(navigate).not.toHaveBeenCalled();
    store.stop();
  });
});

describe('panel actions', () => {
  it('pauses and resumes', () => {
    html(visible('go'));
    const store = createLessonStore(deps);
    store.start(def);
    store.actions.pause();
    expect(store.getSnapshot()?.phase).toBe('paused');
    store.actions.resume();
    expect(store.getSnapshot()?.phase).toBe('step');
    store.stop();
  });

  it('toggles the hint, collapses, and resets the hint on the next step', () => {
    html(visible('go'));
    const store = createLessonStore(deps);
    store.start(def);
    store.actions.toggleHint();
    expect(store.getSnapshot()?.hintOpen).toBe(true);
    store.actions.setCollapsed(true);
    expect(store.getSnapshot()?.collapsed).toBe(true);
    store.actions.skip();
    expect(store.getSnapshot()?.hintOpen).toBe(false);
    store.stop();
  });

  it('show me rings the control, when a ring is wired', () => {
    html(visible('go'));
    const spotlight = vi.fn();
    const store = createLessonStore({ ...deps, spotlight });
    store.start(def);
    store.actions.showMe();
    expect(spotlight).toHaveBeenCalledWith([document.querySelector('[data-tour="go"]')]);
    store.stop();
    const bare = createLessonStore(deps);
    bare.actions.showMe();
    bare.start(def);
    bare.actions.showMe();
    bare.stop();
  });

  it('keep, discard and start next call their hooks and clear the lesson', () => {
    const onKeep = vi.fn();
    const onDiscard = vi.fn();
    const onStartNext = vi.fn();
    const run = (act: 'keep' | 'discard' | 'startNext') => {
      html(visible('last') + visible('final'));
      const store = createLessonStore({ ...deps, onKeep, onDiscard, onStartNext });
      store.start(def, { resume: { step: 4, chapter: 2, version: 2, context: null } });
      store.actions.skip();
      store.actions.skip();
      expect(store.getSnapshot()?.phase).toBe('finished');
      store.actions[act]();
      expect(store.getSnapshot()).toBeNull();
    };
    run('keep');
    run('discard');
    run('startNext');
    expect(onKeep).toHaveBeenCalledWith('demo');
    expect(onDiscard).toHaveBeenCalledWith('demo');
    expect(onStartNext).toHaveBeenCalledWith('demo', 'next');
  });

  it('actions with no lesson running do nothing and call no hook', () => {
    const onKeep = vi.fn();
    const store = createLessonStore({ ...deps, onKeep });
    store.actions.keep();
    store.actions.discard();
    store.actions.startNext();
    store.actions.pause();
    store.actions.skip();
    expect(onKeep).not.toHaveBeenCalled();
    expect(store.getSnapshot()).toBeNull();
  });
});

describe('resume and end', () => {
  it('restores the kept start stamp on resume, and drops it when the lesson ends', () => {
    html(visible('last'));
    localStorage.removeItem('lesson-start:demo');
    const store = createLessonStore(deps);
    store.start(def);
    const kept = Number(localStorage.getItem('lesson-start:demo'));
    expect(kept).toBeGreaterThan(0);
    store.stop();
    localStorage.setItem('lesson-start:demo', String(kept));
    store.start(def, { resume: { step: 5, chapter: 2, version: 2, context: null } });
    expect(localStorage.getItem('lesson-start:demo')).toBe(String(kept));
    store.actions.end();
    expect(localStorage.getItem('lesson-start:demo')).toBeNull();
  });

  it("takes the server's start stamp on resume with an empty browser cache", () => {
    html(visible('last'));
    localStorage.removeItem('lesson-start:demo');
    const store = createLessonStore(deps);
    store.start(def, {
      resume: { step: 5, chapter: 2, version: 2, context: null, startedAt: 1_700_000_000_000 },
    });
    expect(Number(localStorage.getItem('lesson-start:demo'))).toBe(1_700_000_000_000 - 15_000);
    store.stop();
  });

  it('fails closed on resume with no stamp anywhere: the cut-off is the read time', () => {
    html(visible('last'));
    localStorage.removeItem('lesson-start:demo');
    const before = Date.now();
    const store = createLessonStore(deps);
    store.start(def, {
      resume: { step: 5, chapter: 2, version: 2, context: null, startedAt: null },
    });
    expect(Number(localStorage.getItem('lesson-start:demo'))).toBeGreaterThanOrEqual(before);
    store.stop();
  });

  it('resumes at the stored step when the version matches, with the stored context', () => {
    html(visible('last'));
    const store = createLessonStore(deps);
    const context = { deviceId: '0198a0f0-0000-7000-8000-000000000001' };
    store.start(def, { resume: { step: 5, chapter: 2, version: 2, context } });
    expect(store.getSnapshot()?.step?.title).toBe('Final');
    expect(saves.at(-1)).toEqual([
      'demo',
      { status: 'started', step: 5, chapter: 2, version: 2, context },
    ]);
    store.stop();
  });

  it('restarts the chapter when the lesson changed since', () => {
    html(visible('last'));
    const store = createLessonStore(deps);
    store.start(def, { resume: { step: 4, chapter: 2, version: 1, context: null } });
    expect(store.getSnapshot()?.step?.title).toBe('Last');
    store.stop();
  });

  it('a given context wins over the stored one', () => {
    html(visible('go'));
    const store = createLessonStore(deps);
    const context = { sessionId: '0198a0f0-0000-7000-8000-000000000002' };
    store.start(def, { context });
    expect(saves[0]?.[1]).toMatchObject({ context });
    store.stop();
  });

  it('end writes dismissed at the current step and clears', () => {
    html(visible('go'));
    const store = createLessonStore(deps);
    store.start(def);
    store.end();
    expect(saves.at(-1)).toEqual([
      'demo',
      { status: 'dismissed', step: 0, chapter: 0, version: 2, context: null },
    ]);
    expect(store.getSnapshot()).toBeNull();
    store.end();
    expect(saves).toHaveLength(2);
  });

  it('stop writes nothing', () => {
    html(visible('go'));
    const store = createLessonStore(deps);
    store.start(def);
    store.stop();
    expect(saves).toHaveLength(1);
  });

  it('a lesson with fewer than two reachable steps ends quietly, with no done write', () => {
    blocked = new Set(['flag:later']);
    const tiny: LessonDefinition = {
      ...def,
      chapters: [def.chapters[1] as LessonDefinition['chapters'][number]],
    };
    const store = createLessonStore(deps);
    store.start(tiny);
    expect(store.getSnapshot()?.phase).toBe('finished');
    expect(saves).toEqual([]);
    store.stop();
  });

  it('a blocked whole lesson finishes quietly', () => {
    const whole: LessonDefinition = { ...def, blockedUntil: 'flag:later' };
    const store = createLessonStore(deps);
    store.start(whole);
    expect(store.getSnapshot()?.phase).toBe('finished');
    store.stop();
  });

  it('starting another lesson replaces the first', () => {
    html(visible('go'));
    const store = createLessonStore(deps);
    store.start(def);
    store.start({ ...def, id: 'other' });
    expect(store.getSnapshot()?.lessonId).toBe('other');
    store.stop();
  });
});

describe('watchers', () => {
  it('stop listening to the page and the router once the lesson ends', async () => {
    html(visible('go'));
    const store = createLessonStore(deps);
    store.start(def);
    expect(routeListeners).toHaveLength(1);
    store.stop();
    expect(routeListeners).toHaveLength(0);
    click('go');
    await tick(500);
    expect(store.getSnapshot()).toBeNull();
  });
});
