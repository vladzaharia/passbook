import { describe, expect, it } from 'vitest';
import { tour } from '../src/shared/tours/console.ts';
import { lesson } from '../src/shared/tours/lessons/rehearsal-sample/lesson.ts';
import { adaptersSource, indexSource, kitSource, loadersSource, pathsSource } from './gen-tours.ts';

describe('gen-tours', () => {
  it('writes the index, with the lesson beside the tour', () => {
    expect(indexSource([tour], [lesson])).toMatchSnapshot();
  });

  it('writes the loaders', () => {
    expect(loadersSource([tour], [lesson])).toMatchSnapshot();
  });

  it('writes the paths, shared by web and Worker', () => {
    const src = pathsSource([lesson]);
    expect(src).toContain('"launch-a-pass"');
    expect(src.replace(/"art".*\n/g, '')).toMatchSnapshot();
  });

  it('writes web adapters apart from the Worker kit', () => {
    const found = { adapters: ['pass'], kit: ['template'], kinds: ['pass'] };
    const web = adaptersSource(found);
    const worker = kitSource(found);
    expect(web).toContain('"pass": () => import(');
    expect(web).not.toContain('worker/');
    expect(worker).toContain('KIT_BUILDERS');
    expect(worker).toContain('PRACTICE_KINDS');
    expect(worker).not.toContain('web/');
    expect(`${web}${worker}`).toMatchSnapshot();
  });
});
