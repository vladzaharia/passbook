import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { FitEvent } from '@/passkit/print/blocks/types.ts';
import { BlockBoxes } from './print-scene-boxes.tsx';
import { PrintLeftOut } from './print-stage-left-out.tsx';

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
