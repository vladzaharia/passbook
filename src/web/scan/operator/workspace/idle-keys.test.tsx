import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FiveKeys, useLearnedKeys } from './idle-keys.tsx';

function Probe({ staff, onHelp = () => undefined }: { staff: string; onHelp?: () => void }) {
  const learned = useLearnedKeys(staff);
  return <FiveKeys learned={learned} onHelp={onHelp} />;
}
const press = (init: KeyboardEventInit) => act(() => void fireEvent.keyDown(document.body, init));

describe('the Five keys card', () => {
  beforeEach(() => localStorage.clear());

  it('lists the five commands and a single All shortcuts button', () => {
    render(<Probe staff="s1" />);
    expect(screen.getAllByRole('listitem')).toHaveLength(5);
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'All shortcuts' })).toBeTruthy();
  });

  it('marks a key the first time its command runs, and remembers it per person', () => {
    const { unmount } = render(<Probe staff="s1" />);
    press({ key: '/' });
    press({ key: 'Enter', metaKey: true });
    expect(document.querySelectorAll('.op-learn-cell[data-learned]')).toHaveLength(2);
    expect(JSON.parse(localStorage.getItem('op.learned.s1') ?? '[]')).toEqual([
      'search',
      'checkIn',
    ]);
    unmount();
    const again = render(<Probe staff="s1" />);
    expect(document.querySelectorAll('.op-learn-cell[data-learned]')).toHaveLength(2);
    again.unmount();
    render(<Probe staff="s2" />);
    expect(document.querySelectorAll('.op-learn-cell[data-learned]')).toHaveLength(0);
  });

  it('collapses to a line once all five are learned', () => {
    const onHelp = vi.fn();
    render(<Probe staff="s1" onHelp={onHelp} />);
    press({ key: '/' });
    press({ key: 'Enter' });
    press({ key: 'Enter', ctrlKey: true });
    press({ key: 'Escape' });
    press({ key: 'z', metaKey: true });
    expect(screen.queryAllByRole('listitem')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: /All shortcuts/ }));
    expect(onHelp).toHaveBeenCalled();
  });

  it('still works when storage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    render(<Probe staff="s1" />);
    press({ key: '/' });
    expect(document.querySelectorAll('.op-learn-cell[data-learned]')).toHaveLength(1);
    vi.restoreAllMocks();
  });
});
