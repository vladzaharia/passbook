import { describe, expect, it } from 'vitest';
import { tour } from '../src/shared/tours/console.ts';
import { lesson } from '../src/shared/tours/lessons/rehearsal-sample/lesson.ts';
import { indexSource, loadersSource, registrySource } from './gen-tours.ts';

describe('gen-tours', () => {
  it('writes the index, with the lesson beside the tour', () => {
    expect(indexSource([tour], [lesson])).toMatchSnapshot();
  });

  it('writes the loaders', () => {
    expect(loadersSource([tour], [lesson])).toMatchSnapshot();
  });

  it('writes the registry: paths, adapters, kit builders and kinds', () => {
    const found = { adapters: ['pass'], kit: ['template'], kinds: ['pass'] };
    const src = registrySource([lesson], found);
    expect(src).toContain('"launch-a-pass"');
    expect(src).toContain('"pass": () => import(');
    expect(src.replace(/"art".*\n/g, '')).toMatchSnapshot();
  });
});
