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

  it('both sides changing the design is one conflict, named and in words', () => {
    const r = run(
      (d) => {
        m(d).paper.design = 'ticket-stub';
        m(d).paper.custom = { slots: { title: { text: 'Mine' } } };
      },
      (d) => {
        m(d).paper.design = 'boarding';
        m(d).paper.punch = true;
      },
    );
    expect(r.status).toBe('conflicted');
    expect(r.conflicts).toHaveLength(1);
    expect(r.conflicts[0]).toMatchObject({
      kind: 'add-add',
      label: 'Print design',
      text: { ours: 'ticket-stub, 1 slot edit', theirs: 'boarding, punch' },
    });
  });

  it('one side deleting the block against an edit to it is a conflict on the block', () => {
    const r = run(
      (d) => (m(d).paper.design = 'ticket-stub'),
      (d) => delete m(d).paper,
    );
    expect(r.status).toBe('conflicted');
    expect(r.conflicts.map((c) => [c.part, c.kind])).toEqual([['paper', 'modify-delete']]);
  });

  it('one side deleting the block with no edit against it takes the delete', () => {
    const r = run(
      (d) => (m(d).title = 'Other'),
      (d) => delete m(d).paper,
    );
    expect(man(r).paper).toBeUndefined();
  });

  it('a block is never spliced across kinds', () => {
    const blk = (d: any, b: object) =>
      (m(d).paper.blocks = { regions: { details: { blocks: [{ id: 'a', ...b }] } } });
    const r = run(
      (d) => blk(d, { kind: 'note', text: 'x', lines: 3 }),
      (d) => blk(d, { kind: 'heading', text: 'y' }),
    );
    const got = man(r).paper.blocks?.regions.details.blocks[0];
    if (got) expect(got.kind === 'heading' ? 'lines' in got : false).toBe(false);
  });

  it('one side editing a block while the other removes it is not a mixed block', () => {
    const r = run(
      (d) =>
        (m(d).paper.blocks = {
          regions: { details: { blocks: [{ id: 'a', kind: 'note', text: 'x' }] } },
        }),
      (d) => (m(d).paper.blocks = { regions: { details: { blocks: [] } } }),
    );
    const list = man(r).paper.blocks?.regions.details.blocks ?? [];
    for (const b of list) expect(b).toMatchObject({ id: 'a', kind: 'note' });
  });
});
