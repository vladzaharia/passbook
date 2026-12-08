import { describe, expect, it } from 'vitest';
import { cullKeeps, prng, shuffle } from './stage-kit.ts';

describe('stage kit', () => {
  it('shuffles the same way for the same seed', () => {
    const a = shuffle([1, 2, 3, 4, 5], prng(7));
    expect(shuffle([1, 2, 3, 4, 5], prng(7))).toEqual(a);
    expect([...a].sort()).toEqual([1, 2, 3, 4, 5]);
  });

  it('hides a prop over a keep until it clears', () => {
    const stage = document.createElement('div');
    const root = document.createElement('div');
    const prop = document.createElement('div');
    prop.className = 'es-p';
    const set = document.createElement('div');
    set.className = 'es-p set';
    root.append(prop, set);
    stage.append(root);
    const rect = (x: number) => ({ left: x, top: 0, width: 10, height: 10 }) as DOMRect;
    stage.getBoundingClientRect = () => rect(0);
    let x = 5;
    prop.getBoundingClientRect = () => rect(x);
    set.getBoundingClientRect = () => rect(5);
    const keeps = [{ kind: 'code' as const, x: 0, y: 0, w: 20, h: 20 }];
    expect(cullKeeps(root, stage, keeps)).toBe(1);
    expect(prop.classList.contains('cull')).toBe(true);
    expect(set.classList.contains('cull')).toBe(false);
    x = 100;
    expect(cullKeeps(root, stage, keeps)).toBe(0);
    expect(prop.classList.contains('cull')).toBe(false);
  });
});
