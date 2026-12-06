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
  routes: ['/admin/templates'],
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
const here = { id: '/admin/templates', params: {} };
const elsewhere = { id: '/admin/passes', params: {} };

describe('a slow control', () => {
  it('waits longer than the v1 tour does, then blocks', async () => {
    const store = createLessonStore({ ...deps, waitMs: undefined });
    store.start(def);
    await tick(4000);
    expect(store.getSnapshot()?.phase).toBe('seeking');
    await tick(600);
    expect(store.getSnapshot()?.phase).toBe('blocked');
    store.stop();
  });

  it('a control at 4.4 s on the lesson page still finds the step', async () => {
    const store = createLessonStore({ ...deps, waitMs: undefined });
    store.start(def);
    await tick(4400);
    html(visible('go'));
    await tick(130);
    expect(store.getSnapshot()?.phase).toBe('step');
    store.stop();
  });

  it('starts the wait over when the page changes', async () => {
    const store = createLessonStore(deps);
    store.start(def);
    await tick(800);
    go({ id: '/admin/templates/new', params: {} });
    await tick(800);
    expect(store.getSnapshot()?.phase).toBe('seeking');
    await tick(500);
    expect(store.getSnapshot()?.phase).toBe('blocked');
    store.stop();
  });

  it('brings a dropped chapter back when its control appears', async () => {
    const store = createLessonStore(deps);
    store.start(def);
    await tick(1000);
    expect(store.getSnapshot()?.phase).toBe('blocked');
    expect(store.getSnapshot()?.chapters[0]?.state).not.toBe('current');
    html(visible('go'));
    await tick(130);
    const view = store.getSnapshot();
    expect(view?.phase).toBe('step');
    expect(view?.step?.title).toBe('Press it');
    expect(view?.chapters[0]?.state).toBe('current');
    store.stop();
  });
});

describe('off the lesson pages', () => {
  it('a seek that times out elsewhere is a wrong turn, not a missing control', async () => {
    go(elsewhere);
    const store = createLessonStore(deps);
    store.start(def);
    await tick(1000);
    expect(store.getSnapshot()?.phase).toBe('wrongTurn');
    store.stop();
  });

  it('Back with no anchor fills the org into an org route', async () => {
    go(elsewhere);
    const navigate = vi.fn();
    const orgRoute = '/admin/o/$orgId/templates';
    const store = createLessonStore({ ...deps, navigate });
    store.start({ ...def, routes: [orgRoute] });
    await tick(1000);
    expect(store.getSnapshot()?.phase).toBe('wrongTurn');
    store.actions.back();
    expect(navigate).toHaveBeenCalledWith({ id: orgRoute, params: { orgId: 'o1' } });
    store.stop();
  });

  it('Back with no anchor goes to the first page the lesson teaches', async () => {
    go(elsewhere);
    const navigate = vi.fn();
    const store = createLessonStore({ ...deps, navigate });
    store.start(def);
    await tick(1000);
    store.actions.back();
    expect(navigate).toHaveBeenCalledWith({ id: '/admin/templates', params: {} });
    store.stop();
  });

  it('coming back to a lesson page clears a wrong turn that had no anchor', async () => {
    go(elsewhere);
    const store = createLessonStore(deps);
    store.start(def);
    await tick(1000);
    html(visible('go'));
    go(here);
    await tick(260);
    expect(store.getSnapshot()?.phase).toBe('step');
    store.stop();
  });

  it('a lesson that lists no routes never judges the page', async () => {
    go(elsewhere);
    const store = createLessonStore(deps);
    store.start({ ...def, routes: [] });
    await tick(1000);
    expect(store.getSnapshot()?.phase).toBe('blocked');
    store.stop();
  });
});

describe('wandering from a step', () => {
  it('a click that moves the page is not a wrong turn', async () => {
    html(visible('go') + visible('note'));
    const store = createLessonStore(deps);
    store.start(def);
    click('go');
    go(elsewhere);
    await tick(120);
    expect(store.getSnapshot()?.phase).toBe('passed');
    store.stop();
  });

  it('a step whose own control opens a page and is checked by an entity is not a wrong turn', async () => {
    html(visible('go') + visible('note') + visible('make'));
    const store = createLessonStore(deps);
    store.start(def);
    click('go');
    await tick(250);
    expect(store.getSnapshot()?.step?.title).toBe('Read it');
    store.actions.skip();
    await tick(10);
    expect(store.getSnapshot()?.step?.title).toBe('Make it');
    click('make');
    go({ id: '/admin/templates/new', params: {} });
    await tick(130);
    expect(store.getSnapshot()?.phase).toBe('step');
    store.stop();
  });

  it('a click excuses only the page it led to; wandering on from there is a wrong turn', async () => {
    html(visible('make'));
    const store = createLessonStore(deps);
    const first = def.chapters[0]!;
    store.start({
      ...def,
      chapters: [{ ...first, steps: [first.steps[2]!, first.steps[0]!] }, ...def.chapters.slice(1)],
    });
    expect(store.getSnapshot()?.phase).toBe('step');
    click('make');
    go({ id: '/admin/templates/new', params: {} });
    await tick(130);
    expect(store.getSnapshot()?.phase).toBe('step');
    go(elsewhere);
    await tick(130);
    expect(store.getSnapshot()?.phase).toBe('wrongTurn');
    store.stop();
  });

  it('the same route with other params is a wrong turn', async () => {
    html(visible('go'));
    go({ id: '/admin/passes/$passId', params: { passId: 'a' } });
    const store = createLessonStore({ ...deps, route: { ...deps.route, current: () => route } });
    store.start({ ...def, routes: [] });
    expect(store.getSnapshot()?.phase).toBe('step');
    go({ id: '/admin/passes/$passId', params: { passId: 'b' } });
    await tick(130);
    expect(store.getSnapshot()?.phase).toBe('wrongTurn');
    store.stop();
  });

  it('a step placed outside the app does not wander', async () => {
    html(visible('go'));
    const store = createLessonStore(deps);
    const outside: LessonDefinition = {
      ...def,
      chapters: [
        {
          ...def.chapters[0]!,
          steps: [
            { kind: 'do', title: 'Press it', body: 'Press it.', target: 'go', in: 'outside' },
            ...def.chapters[0]!.steps.slice(1),
          ],
        },
        ...def.chapters.slice(1),
      ],
    };
    store.start(outside);
    go(elsewhere);
    await tick(130);
    expect(store.getSnapshot()?.phase).toBe('step');
    store.stop();
  });
});
