import { describe, expect, it } from 'vitest';
import {
  afterClick,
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
  const step = {};
  it('is false with no anchor', () => {
    expect(wandered(step, [null, null], at('/b'))).toBe(false);
  });
  it('is true off every anchor, false on any', () => {
    expect(wandered(step, [at('/a')], at('/b'))).toBe(true);
    expect(wandered(step, [at('/a')], at('/a'))).toBe(false);
    expect(wandered(step, [at('/a'), at('/b')], at('/b'))).toBe(false);
    expect(wandered(step, [at('/a'), at('/b')], at('/c'))).toBe(true);
  });
  it('forgives steps placed where no route owns them', () => {
    expect(wandered({ in: 'outside' }, [at('/a')], at('/b'))).toBe(false);
    expect(wandered({ in: 'overlay' }, [at('/a')], at('/b'))).toBe(false);
    expect(wandered({ in: 'dialog' }, [at('/a')], at('/b'))).toBe(true);
  });
});

describe('afterClick', () => {
  it('keeps the page the click led to, once', () => {
    expect(afterClick(at('/a'), null, at('/b'), true)).toEqual(at('/b'));
    expect(afterClick(at('/a'), at('/b'), at('/c'), true)).toEqual(at('/b'));
  });
  it('does nothing without a click or a move', () => {
    expect(afterClick(at('/a'), null, at('/b'), false)).toBeNull();
    expect(afterClick(at('/a'), null, at('/a'), true)).toBeNull();
    expect(afterClick(null, null, at('/b'), true)).toBeNull();
  });
});

describe('firstRoute', () => {
  const org = '/admin/o/$orgId/templates';
  it('fills $orgId from the current page, else from the org', () => {
    expect(firstRoute([org], at('/x', { orgId: 'o1' }))).toEqual({
      id: org,
      params: { orgId: 'o1' },
    });
    expect(firstRoute([org], at('/x'), 'o2')).toEqual({ id: org, params: { orgId: 'o2' } });
  });
  it('skips a route that still lacks a param, and is null when none is left', () => {
    expect(firstRoute(['/p/$id', '/p'], at('/x'), 'o1')).toEqual({ id: '/p', params: {} });
    expect(firstRoute(['/p/$id'], at('/x'), 'o1')).toBeNull();
    expect(firstRoute([], at('/x'))).toBeNull();
  });
});

describe('seekGaveUp', () => {
  it('is a missing control on the lesson pages and a wrong turn off them', () => {
    expect(seekGaveUp(['/a'], at('/a'), 'go')).toEqual({ type: 'missing', need: 'go' });
    expect(seekGaveUp(['/a'], at('/b'), 'go')).toEqual({ type: 'route', ok: false });
  });
});
