import { describe, expect, it } from 'vitest';
import {
  firstRoute,
  onAnchor,
  onLessonRoute,
  routeKey,
  seekGaveUp,
  wandered,
} from './route-guard.ts';

const at = (id: string, params: Record<string, string> = {}) => ({ id, params });

describe('routeKey', () => {
  it('does not depend on param order', () => {
    expect(routeKey(at('/a', { x: '1', y: '2' }))).toBe(routeKey(at('/a', { y: '2', x: '1' })));
    expect(routeKey(at('/a', { x: '1' }))).not.toBe(routeKey(at('/a', { x: '2' })));
  });
});

describe('onAnchor', () => {
  it('needs the same id and every param the anchor had', () => {
    expect(onAnchor(at('/a'), at('/a/'))).toBe(true);
    expect(onAnchor(at('/a'), at('/b'))).toBe(false);
    expect(onAnchor(at('/p/$id', { id: '1' }), at('/p/$id', { id: '1' }))).toBe(true);
    expect(onAnchor(at('/p/$id', { id: '1' }), at('/p/$id', { id: '2' }))).toBe(false);
    expect(onAnchor(at('/a'), at('/a', { extra: 'x' }))).toBe(true);
  });
});

describe('onLessonRoute', () => {
  it('counts every page when the lesson lists none', () => {
    expect(onLessonRoute([], at('/anywhere'))).toBe(true);
  });
  it('matches a listed route or a page under it, not a sibling prefix', () => {
    const routes = ['/admin/templates'];
    expect(onLessonRoute(routes, at('/admin/templates'))).toBe(true);
    expect(onLessonRoute(routes, at('/admin/templates/new'))).toBe(true);
    expect(onLessonRoute(routes, at('/admin/templates-old'))).toBe(false);
    expect(onLessonRoute(routes, at('/admin/passes'))).toBe(false);
  });
});

describe('wandered', () => {
  const step = { target: 'go' };
  const none = new Set<string>();
  it('is false with no anchor', () => {
    expect(wandered(step, null, at('/b'), none)).toBe(false);
  });
  it('is true off the anchor, false on it', () => {
    expect(wandered(step, at('/a'), at('/b'), none)).toBe(true);
    expect(wandered(step, at('/a'), at('/a'), none)).toBe(false);
  });
  it('forgives the step own click', () => {
    expect(wandered(step, at('/a'), at('/b'), new Set(['go']))).toBe(false);
    expect(wandered(step, at('/a'), at('/b'), new Set(['other']))).toBe(true);
  });
  it('forgives steps placed where no route owns them', () => {
    expect(wandered({ ...step, in: 'outside' }, at('/a'), at('/b'), none)).toBe(false);
    expect(wandered({ ...step, in: 'overlay' }, at('/a'), at('/b'), none)).toBe(false);
    expect(wandered({ ...step, in: 'dialog' }, at('/a'), at('/b'), none)).toBe(true);
  });
});

describe('firstRoute', () => {
  it('skips routes that need params, and is null when none is left', () => {
    expect(firstRoute(['/p/$id', '/p'])).toEqual({ id: '/p', params: {} });
    expect(firstRoute(['/p/$id'])).toBeNull();
    expect(firstRoute([])).toBeNull();
  });
});

describe('seekGaveUp', () => {
  it('is a missing control on the lesson pages and a wrong turn off them', () => {
    expect(seekGaveUp(['/a'], at('/a'), 'go')).toEqual({ type: 'missing', need: 'go' });
    expect(seekGaveUp(['/a'], at('/b'), 'go')).toEqual({ type: 'route', ok: false });
  });
});
