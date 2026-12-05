import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { FitEvent } from '@/passkit/print/blocks/types.ts';
import { SIGNATURE } from '@/passkit/print/layout-fixtures.ts';
import { printLook } from './print-look.ts';
import { fitNotes } from './print-outline-fit.ts';
import { BlockBoxes } from './print-scene-boxes.tsx';
import { PrintStage } from './print-stage.tsx';
import { PrintLeftOut } from './print-stage-left-out.tsx';

const fonts = vi.hoisted(() => vi.fn(() => ({ ready: true, inline: false })));
vi.mock('../../../paper/use-print-fonts.ts', () => ({ usePrintFonts: fonts }));

const names = new Map([
  ['a', 'Note, One'],
  ['b', 'Note, Two'],
]);
const rect = { x: 1, y: 1, w: 10, h: 5 };

describe('block boxes on the stage', () => {
  it('hovers, picks and outlines', () => {
    const onHover = vi.fn();
    const onPick = vi.fn();
    const { container, rerender } = render(
      <svg role="img" aria-label="x">
        <BlockBoxes
          boxes={[
            { id: 'a', slot: 's', rect },
            { id: 'b', slot: 's', rect },
          ]}
          hover={null}
          selected={null}
          names={names}
          onHover={onHover}
          onPick={onPick}
        />
      </svg>,
    );
    const a = screen.getByRole('button', { name: 'Note, One' });
    fireEvent.pointerEnter(a);
    expect(onHover).toHaveBeenCalledWith('a');
    fireEvent.click(a);
    expect(onPick).toHaveBeenCalledWith('a');
    expect(container.querySelector('[data-outline]')).toBeNull();
    rerender(
      <svg role="img" aria-label="x">
        <BlockBoxes
          boxes={[{ id: 'a', slot: 's', rect }]}
          hover="a"
          selected={null}
          names={names}
          onHover={onHover}
          onPick={onPick}
        />
      </svg>,
    );
    expect(container.querySelector('[data-outline="a"]')).not.toBeNull();
  });
});

describe('left out list', () => {
  const ev = (block: string, event: FitEvent['event']): FitEvent =>
    ({ slot: 's', block, event, face: 'back', size: 'cr80' }) as FitEvent;
  it('lists dropped blocks only and picks one', () => {
    const onPick = vi.fn();
    render(
      <PrintLeftOut
        events={[ev('a', 'dropped'), ev('b', 'shrunk')]}
        names={names}
        selected={null}
        onPick={onPick}
      />,
    );
    expect(screen.queryByText('Note, Two')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show Note, One' }));
    expect(onPick).toHaveBeenCalledWith('a');
  });
  it('lists an omitted block with the not-on-this-size words', () => {
    render(
      <PrintLeftOut
        events={[ev('a', 'omitted')]}
        names={names}
        selected={null}
        onPick={() => {}}
      />,
    );
    expect(screen.getByRole('button', { name: 'Show Note, One' }).textContent).toContain(
      'Not on this size',
    );
  });
  it('lists the blocks of a region the design does not map', () => {
    const e = { ...ev('', 'unmapped'), region: 'info' } as FitEvent;
    render(
      <PrintLeftOut
        events={[e]}
        blocks={{ info: [{ id: 'a', kind: 'note', text: 'x' }] } as never}
        names={names}
        selected={null}
        onPick={() => {}}
      />,
    );
    expect(screen.getByRole('button', { name: 'Show Note, One' })).toBeTruthy();
  });
  it('renders nothing when nothing is left out', () => {
    const { container } = render(
      <PrintLeftOut events={[ev('b', 'shrunk')]} names={names} selected={null} onPick={() => {}} />,
    );
    expect(container.firstChild).toBeNull();
  });
});

describe('fit badges and the left-out list agree', () => {
  const at = (block: string, event: FitEvent['event'], slot: string): FitEvent =>
    ({ slot, block, event, face: 'back', size: 'cr80' }) as FitEvent;
  it('a moved-on, then dropped block says Left out and is listed; a moved block says Moved', () => {
    const events = [
      at('a', 'moved', 'r-details'),
      at('a', 'moved', 'r-info'),
      at('a', 'dropped', 'r-foot'),
      at('b', 'moved', 'r-details'),
      at('b', 'moved', 'r-info'),
      at('c', 'shrunk', 'r-details'),
    ];
    const badges = new Map<string, string | undefined>();
    for (const n of fitNotes(events)) if (!badges.has(n.block)) badges.set(n.block, n.badge);
    expect(badges.get('a')).toBe('Left out');
    expect(badges.get('b')).toBe('Moved');
    expect(badges.get('c')).toBe('Smaller');
    render(
      <PrintLeftOut
        events={events}
        names={
          new Map([
            ['a', 'A'],
            ['b', 'B'],
            ['c', 'C'],
          ])
        }
        selected={null}
        onPick={() => {}}
      />,
    );
    const listed = screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'));
    expect(listed).toEqual(['Show A']);
    for (const [id, badge] of badges)
      expect(badge === 'Left out').toBe(listed.includes(`Show ${id.toUpperCase()}`));
  });
});

describe('an unmapped region on the outline', () => {
  it('gives each of its blocks the Left out badge, as the list does', () => {
    const e = {
      slot: '',
      block: '',
      event: 'unmapped',
      region: 'info',
      face: 'back',
      size: 'cr80',
    };
    const blocks = { info: [{ id: 'a', kind: 'note', text: 'x' }] } as never;
    const notes = fitNotes([e as FitEvent], blocks);
    expect(notes.map((n) => [n.block, n.badge])).toEqual([['a', 'Left out']]);
    render(
      <PrintLeftOut
        events={[e as FitEvent]}
        blocks={blocks}
        names={names}
        selected={null}
        onPick={() => {}}
      />,
    );
    expect(screen.getByRole('button', { name: 'Show Note, One' })).toBeTruthy();
  });
});

describe('the stage', () => {
  it('adopts the print fonts and sizes the scene by width with its aspect kept', () => {
    render(
      <PrintStage
        designId="fixture"
        design={SIGNATURE}
        size="cr80"
        look={printLook({}, null, null)}
        face={0}
        blocks={undefined}
        paper={{}}
        orgId={undefined}
        names={names}
        hover={null}
        selected={null}
        onHover={() => {}}
        onPick={() => {}}
      />,
    );
    expect(fonts).toHaveBeenCalled();
    const scene = screen.getByTestId('print-scene');
    expect(scene.style.aspectRatio).not.toBe('');
    expect(scene.parentElement?.className).toContain('[&_svg]:w-full');
    expect(scene.parentElement?.className).toContain('[&_svg]:h-full');
    expect(scene.querySelector('svg')).not.toBeNull();
  });
});
