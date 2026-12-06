import { describe, expect, it } from 'vitest';
import { eagerFiles, STARTUP_BUDGET_BYTES, startupProblems } from './check-worker-startup.ts';

const files: Record<string, string> = {
  'd/index.js':
    'import{a}from"./assets/a.js";import"./assets/b.js";const x=()=>import("./assets/lazy.js");',
  'd/assets/a.js': 'export const a=1;import{c}from"./c.js";',
  'd/assets/b.js': 'export const b=1;export*from"./d.js";export{e}from"./e.js";',
  'd/assets/d.js': 'export const d=1;',
  'd/assets/e.js': 'export const e=1;',
  'd/assets/c.js': 'export const c=1;',
  'd/assets/lazy.js': 'export const l=1;',
};

describe('worker startup budget', () => {
  it('follows static imports and leaves dynamic ones out', () => {
    const got = eagerFiles((f) => files[f] as string, 'd/index.js');
    expect([...got.keys()].sort()).toEqual([
      'd/assets/a.js',
      'd/assets/b.js',
      'd/assets/c.js',
      'd/assets/d.js',
      'd/assets/e.js',
      'd/index.js',
    ]);
  });

  it('reports a total over budget with the largest files', () => {
    const over = new Map([['d/index.js', STARTUP_BUDGET_BYTES + 1]]);
    expect(startupProblems(over)[0]).toContain('d/index.js');
    expect(startupProblems(new Map([['d/index.js', 10]]))).toEqual([]);
  });
});
