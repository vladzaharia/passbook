import { describe, expect, it } from 'vitest';
import { ids, man, run } from './merge-test-fixtures.ts';

const m = (d: any) => d.manifest;

describe('paper design group', () => {
  it('a design switch against slot edits on the old design is one conflict', () => {
    const r = run(
      (d) => (m(d).paper.custom = { slots: { title: { text: 'Mine' } } }),
      (d) => (m(d).paper.design = 'ticket-stub'),
    );
    expect(r.status).toBe('conflicted');
    expect(ids(r)).toHaveLength(1);
  });

  it('one side changing the group merges clean, with the other keys untouched', () => {
    const r = run(
      (d) => {
        m(d).paper.design = 'ticket-stub';
        m(d).paper.faces = 'front';
      },
      (d) => m(d).paper.fields.push('tier'),
    );
    expect(r.status).toBe('clean');
    expect(man(r).paper).toMatchObject({ design: 'ticket-stub', faces: 'front' });
    expect(man(r).paper.fields).toContain('tier');
  });

  it('keys outside the group still merge on their own', () => {
    const r = run(
      (d) => {
        m(d).paper.custom = { slots: { title: { text: 'Mine' } } };
      },
      (d) => (m(d).paper.size = 'letter'),
    );
    expect(r.status).toBe('clean');
    expect(man(r).paper).toMatchObject({
      size: 'letter',
      custom: { slots: { title: { text: 'Mine' } } },
    });
  });
});
