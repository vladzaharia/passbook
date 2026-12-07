import { describe, expect, it } from 'vitest';
import { evaluate, type Snapshot } from '../../../../web/ui/lesson/evaluate.ts';
import { lesson } from './lesson.ts';

const snap = (screen: string | null, deviceId = 'd1'): Snapshot => ({
  route: { id: '/x', params: {} },
  clicked: new Set(),
  fields: {},
  open: [],
  entities: { 'lobby-device': [{ id: 'd1', sessionId: 's1', screen, at: 1 }] },
  refs: { kit: {}, context: { deviceId }, made: {} },
  next: false,
});

const checkOf = (title: string) => {
  const step = lesson.chapters.flatMap((c) => c.steps).find((s) => s.title === title);
  if (!step?.check) throw new Error(`no check on ${title}`);
  return step.check;
};

describe('open-the-lobby checks', () => {
  it('Pause ticks on screen paused only', () => {
    expect(evaluate(checkOf('Pause'), snap('paused')).ok).toBe(true);
    expect(evaluate(checkOf('Pause'), snap('home')).ok).toBe(false);
    expect(evaluate(checkOf('Pause'), snap(null)).ok).toBe(false);
  });

  it('Resume ticks on screen home only', () => {
    expect(evaluate(checkOf('Resume'), snap('home')).ok).toBe(true);
    expect(evaluate(checkOf('Resume'), snap('paused')).ok).toBe(false);
  });

  it('another device paused does not count', () => {
    expect(evaluate(checkOf('Pause'), snap('paused', 'd2')).ok).toBe(false);
  });

  it('How to scan ticks while a guest is being served', () => {
    for (const s of ['welcome', 'choose', 'partial', 'goodbye'])
      expect(evaluate(checkOf('How to scan'), snap(s)).ok).toBe(true);
    expect(evaluate(checkOf('How to scan'), snap('home')).ok).toBe(false);
  });

  it('waits on the guest-view chapter only, and needs manage, never a role name', () => {
    expect(lesson.chapters.map((c) => c.blockedUntil)).toEqual([
      undefined,
      undefined,
      'marker:lobby-accepted-1327',
    ]);
    expect(lesson.needs.caps).toEqual(['scanning:manage']);
    expect(lesson.minutes).toBe(lesson.chapters.reduce((n, c) => n + c.minutes, 0));
  });
});
