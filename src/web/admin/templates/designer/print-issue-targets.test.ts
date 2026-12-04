import { describe, expect, it } from 'vitest';
import { sampleDoc } from './fixtures.ts';
import { issueTarget } from './targets.ts';

const at = (code: string, path: string) =>
  issueTarget({ severity: 'error', code, message: 'm', path }, sampleDoc());

describe('print issue targets', () => {
  it('sends a fixed slot to its row and other custom edits to the group', () => {
    expect(at('PAPER_SLOT', 'paper.custom.slots.title')).toEqual({
      section: 'print-design',
      key: 'fixed:title',
    });
    expect(at('PAPER_SLOT', 'paper.custom')).toEqual({ section: 'print-design', key: 'fixed' });
  });

  it('sends a refused locked or decor slot to its row', () => {
    for (const code of ['PAPER_SLOT_LOCKED', 'PAPER_SLOT_DECOR'])
      expect(at(code, 'paper.custom.slots.footer')).toEqual({
        section: 'print-design',
        key: 'fixed:footer',
      });
  });

  it('sends options, colours and images to their disclosures', () => {
    expect(at('PAPER_OPTION', 'paper.custom.options.tone')?.key).toBe('options');
    expect(at('PAPER_COLOR', 'paper.palette')?.key).toBe('colours');
    expect(at('PAPER_CONTRAST', 'paper.palette.fg')?.key).toBe('colours');
    expect(at('PAPER_ART', 'paper.art')?.key).toBe('images');
    expect(at('X', 'print-front.png')).toEqual({ section: 'print-design', key: 'images' });
    expect(at('PAPER_INK', 'paper.ink')?.key).toBe('options');
  });

  it('sends the design, size and faces to the Design row', () => {
    for (const path of ['paper.design', 'paper.size', 'paper.faces', 'paper.other'])
      expect(at('PAPER_DESIGN', path)).toEqual({ section: 'print-design', key: 'design' });
  });

  it('keeps a block issue on its block', () => {
    expect(at('PAPER_BLOCK_FIT', 'paper.blocks.regions.lead.blocks.0')?.section).toBe(
      'print-blocks',
    );
  });
});
